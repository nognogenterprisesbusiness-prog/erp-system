import { createClient } from "@/lib/supabase/server";
import { getGeminiApiKey } from "@/lib/ai/gemini";
import { getSuggestedQuestionsForRoles } from "@/lib/ai/knowledge";
import { getApiUser, privateAiJson, readAiQuota } from "@/lib/ai/server";
import { sanitizeSessionTitle } from "@/lib/ai/links";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getApiUser();
  if (!user) return privateAiJson({ message: "Sign in required." }, { status: 401 });

  const supabase = await createClient();
  const [{ data: sessions, error }, quota] = await Promise.all([
    supabase
      .from("ai_chat_sessions")
      .select("id,title,created_at,updated_at")
      .eq("user_id", user.userId)
      .order("updated_at", { ascending: false })
      .limit(30),
    readAiQuota(),
  ]);

  return privateAiJson({
    sessions: error ? [] : (sessions ?? []),
    historyAvailable: !error,
    quota,
    configured: Boolean(getGeminiApiKey()),
    suggestedQuestions: getSuggestedQuestionsForRoles(user.roles),
  });
}

export async function POST(request: Request) {
  const user = await getApiUser();
  if (!user) return privateAiJson({ message: "Sign in required." }, { status: 401 });

  let title = "New guide chat";
  try {
    const body = (await request.json()) as { title?: unknown };
    if (typeof body?.title === "string" && body.title.trim()) {
      title = sanitizeSessionTitle(body.title);
    }
  } catch {
    // Empty body is fine; default title is used.
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_chat_sessions")
    .insert({ user_id: user.userId, title })
    .select("id,title,created_at,updated_at")
    .single();

  if (error || !data) {
    return privateAiJson({ message: "Could not start a new chat session." }, { status: 503 });
  }

  return privateAiJson({ session: data }, { status: 201 });
}
