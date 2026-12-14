import { uuidSchema } from "@nognog/domain";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { GeminiApiError, getGeminiApiKey, streamGeminiGuide, type GeminiTurn } from "@/lib/ai/gemini";
import { buildAssistantSystemPrompt, buildFallbackGuideReply, type GuideLink } from "@/lib/ai/knowledge";
import { extractVerifiedGuideLinks, sanitizeSessionTitle } from "@/lib/ai/links";
import { evaluateQueryScope } from "@/lib/ai/scope";
import { consumeAiQuota, getApiUser, privateAiJson } from "@/lib/ai/server";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const chatRequestSchema = z.object({
  sessionId: z.string().optional(),
  message: z.string().trim().min(1, "Enter a question first.").max(1000, "Keep questions under 1,000 characters."),
  currentPath: z.string().max(256).optional(),
});

function sseFrame(event: string, payload: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

export async function POST(request: Request) {
  const user = await getApiUser();
  if (!user) return privateAiJson({ message: "Sign in required." }, { status: 401 });

  let parsedBody: z.infer<typeof chatRequestSchema>;
  try {
    const raw = await request.json();
    const parsed = chatRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return privateAiJson({ message: parsed.error.issues[0]?.message ?? "Invalid question." }, { status: 400 });
    }
    parsedBody = parsed.data;
  } catch {
    return privateAiJson({ message: "Invalid JSON request body." }, { status: 400 });
  }

  if (parsedBody.sessionId && !uuidSchema.safeParse(parsedBody.sessionId).success) {
    return privateAiJson({ message: "Invalid chat session." }, { status: 400 });
  }

  // Enforce atomic PostgreSQL + free-tier rate limits BEFORE touching Gemini.
  const quotaResult = await consumeAiQuota(user.userId);
  if (!quotaResult.allowed) {
    return privateAiJson(
      {
        code: "rate_limited",
        reason: quotaResult.reason,
        message: quotaResult.message,
        retryAfterSeconds: quotaResult.retryAfterSeconds,
        quota: quotaResult.quota,
      },
      {
        status: 429,
        headers: { "Retry-After": String(quotaResult.retryAfterSeconds) },
      }
    );
  }

  const supabase = await createClient();
  let sessionId = parsedBody.sessionId ?? null;
  let sessionTitle = sanitizeSessionTitle(parsedBody.message);
  let persistedHistoryAvailable = true;
  let priorTurns: GeminiTurn[] = [];

  // Load or create persistent chat session.
  try {
    if (sessionId) {
      const { data: existing, error: existingError } = await supabase
        .from("ai_chat_sessions")
        .select("id,title")
        .eq("id", sessionId)
        .eq("user_id", user.userId)
        .maybeSingle();

      if (existingError) {
        persistedHistoryAvailable = false;
      } else if (!existing) {
        return privateAiJson({ message: "Chat session not found." }, { status: 404 });
      } else {
        sessionTitle = existing.title;
        const { data: recentMessages } = await supabase
          .from("ai_chat_messages")
          .select("role,content")
          .eq("session_id", sessionId)
          .eq("user_id", user.userId)
          .order("created_at", { ascending: false })
          .limit(6);

        priorTurns = (recentMessages ?? [])
          .reverse()
          .map((m) => ({
            role: m.role === "assistant" ? ("model" as const) : ("user" as const),
            text: m.content.slice(0, 1800),
          }));

        if (sessionTitle === "New guide chat") {
          const nextTitle = sanitizeSessionTitle(parsedBody.message);
          sessionTitle = nextTitle;
          await supabase.from("ai_chat_sessions").update({ title: nextTitle }).eq("id", sessionId).eq("user_id", user.userId);
        }
      }
    } else {
      const { data: created, error: createError } = await supabase
        .from("ai_chat_sessions")
        .insert({ user_id: user.userId, title: sessionTitle })
        .select("id,title")
        .single();

      if (createError || !created) {
        persistedHistoryAvailable = false;
      } else {
        sessionId = created.id;
        sessionTitle = created.title;
      }
    }

    if (persistedHistoryAvailable && sessionId) {
      await supabase.from("ai_chat_messages").insert({
        session_id: sessionId,
        user_id: user.userId,
        role: "user",
        content: parsedBody.message,
        page_path: parsedBody.currentPath?.slice(0, 256) ?? null,
      });
    }
  } catch {
    persistedHistoryAvailable = false;
  }

  const { systemPrompt, candidateLinks, topRagScore } = buildAssistantSystemPrompt({
    userName: user.profile.full_name,
    roles: user.roles,
    currentPath: parsedBody.currentPath,
    userQuery: parsedBody.message,
  });

  const scopeDecision = evaluateQueryScope({
    query: parsedBody.message,
    hasPriorContext: priorTurns.length > 0,
    topRagScore,
  });

  const historyForModel: GeminiTurn[] = [...priorTurns, { role: "user", text: parsedBody.message }];
  const apiKey = getGeminiApiKey();
  const encoder = new TextEncoder();
  const streamAbortController = new AbortController();

  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      streamAbortController.abort();
    },
    async start(controller) {
      const send = (event: string, payload: unknown) => {
        try {
          controller.enqueue(encoder.encode(sseFrame(event, payload)));
        } catch {
          // Stream closed by client.
        }
      };

      send("meta", {
        sessionId,
        sessionTitle,
        quota: quotaResult.quota,
      });

      let fullText = "";
      let usedModel = "manual-fallback";
      let verifiedLinks: GuideLink[] = [];

      const streamTextSmoothly = async (text: string) => {
        const chunks = text.match(/\S+\s*|\n+/g) ?? [text];
        for (let i = 0; i < chunks.length; i += 3) {
          if (streamAbortController.signal.aborted) break;
          const piece = chunks.slice(i, i + 3).join("");
          fullText += piece;
          send("chunk", { text: piece });
          await new Promise((resolve) => setTimeout(resolve, 14));
        }
      };

      try {
        if (scopeDecision.kind === "refuse") {
          usedModel = "scope-guard";
          await streamTextSmoothly(scopeDecision.reply);
          verifiedLinks = [
            { href: "/manual", label: "User Manual", description: "Browse all Nognog ERP guides" },
            { href: "/training", label: "Training Videos", description: "Watch step-by-step role tutorials" },
          ];
        } else if (scopeDecision.kind === "greeting") {
          usedModel = "scope-guard";
          await streamTextSmoothly(scopeDecision.reply);
          verifiedLinks = [
            { href: "/manual", label: "User Manual", description: "Browse all Nognog ERP guides" },
            { href: "/training", label: "Training Videos", description: "Watch step-by-step role tutorials" },
          ];
        } else if (!apiKey) {
          const fallback = buildFallbackGuideReply({
            query: parsedBody.message,
            roles: user.roles,
            notice:
              "*Nognog AI Guide is showing the built-in manual because `GEMINI_API_KEY` is not set on this server yet.*",
          });
          await streamTextSmoothly(fallback.content);
          verifiedLinks = fallback.links;
        } else {
          for await (const piece of streamGeminiGuide({
            apiKey,
            systemPrompt,
            history: historyForModel,
            signal: streamAbortController.signal,
          })) {
            usedModel = piece.model;
            fullText += piece.delta;
            send("chunk", { text: piece.delta });
          }

          if (!fullText.trim()) {
            const fallback = buildFallbackGuideReply({
              query: parsedBody.message,
              roles: user.roles,
              notice: "*Gemini returned an empty response, so here is the matching Nognog manual guide.*",
            });
            await streamTextSmoothly(fallback.content);
            verifiedLinks = fallback.links;
          } else {
            verifiedLinks = extractVerifiedGuideLinks(fullText, user.roles, candidateLinks, 4);
          }
        }
      } catch (error) {
        if (streamAbortController.signal.aborted) {
          controller.close();
          return;
        }
        console.error("[ai-guide] Falling back to manual guide:", error);
        const isUpstreamBusy = error instanceof GeminiApiError && (error.status === 429 || error.status === 503);
        const isAuthError = error instanceof GeminiApiError && (error.status === 400 || error.status === 401 || error.status === 403);
        const safeDiagnostic =
          user.roles.includes("admin") && error instanceof Error
            ? ` [Admin diagnostic: ${error instanceof GeminiApiError ? `HTTP ${error.status} — ` : `${error.name}: `}${error.message.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[redacted]").slice(0, 180)}]`
            : "";
        const notice = isUpstreamBusy
          ? `*Gemini's free-tier quota is busy right now — here is the matching Nognog manual guide while it cools down.${safeDiagnostic}*`
          : isAuthError
            ? `*Gemini rejected the API key or model configuration (HTTP ${error.status}) — please verify \`GEMINI_API_KEY\` in Vercel and make sure it has no HTTP-referrer restriction. Showing the matching Nognog manual guide meanwhile.${safeDiagnostic}*`
            : `*Could not reach Gemini right now — here is the matching Nognog manual guide instead.${safeDiagnostic}*`;
        if (!fullText.trim()) {
          const fallback = buildFallbackGuideReply({
            query: parsedBody.message,
            roles: user.roles,
            notice,
          });
          await streamTextSmoothly(fallback.content);
          verifiedLinks = fallback.links;
        } else {
          verifiedLinks = extractVerifiedGuideLinks(fullText, user.roles, candidateLinks, 4);
        }
      }

      let assistantMessageId: string | null = null;
      if (persistedHistoryAvailable && sessionId && fullText.trim()) {
        try {
          const { data: saved } = await supabase
            .from("ai_chat_messages")
            .insert({
              session_id: sessionId,
              user_id: user.userId,
              role: "assistant",
              content: fullText.slice(0, 16000),
              links: verifiedLinks,
              page_path: parsedBody.currentPath?.slice(0, 256) ?? null,
              model: usedModel,
            })
            .select("id")
            .single();
          assistantMessageId = saved?.id ?? null;
        } catch {
          // Do not fail the completed answer if persistence hits a transient issue.
        }
      }

      send("done", {
        messageId: assistantMessageId,
        sessionId,
        sessionTitle,
        content: fullText,
        links: verifiedLinks,
        model: usedModel,
        quota: quotaResult.quota,
      });

      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
