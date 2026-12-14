import { uuidSchema } from "@nognog/domain";
import { createClient } from "@/lib/supabase/server";
import { getApiUser, privateAiJson } from "@/lib/ai/server";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return privateAiJson({ message: "Sign in required." }, { status: 401 });

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return privateAiJson({ message: "Invalid session id." }, { status: 400 });
  }

  const supabase = await createClient();
  const { data: session, error: sessionError } = await supabase
    .from("ai_chat_sessions")
    .select("id,title,created_at,updated_at")
    .eq("id", id)
    .eq("user_id", user.userId)
    .maybeSingle();

  if (sessionError) return privateAiJson({ message: "Could not load chat session." }, { status: 503 });
  if (!session) return privateAiJson({ message: "Chat session not found." }, { status: 404 });

  const { data: messages, error: messagesError } = await supabase
    .from("ai_chat_messages")
    .select("id,role,content,links,page_path,model,created_at")
    .eq("session_id", id)
    .eq("user_id", user.userId)
    .order("created_at", { ascending: true })
    .limit(100);

  if (messagesError) return privateAiJson({ message: "Could not load chat messages." }, { status: 503 });

  return privateAiJson({
    session,
    messages: (messages ?? []).map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      links: Array.isArray(m.links) ? m.links : [],
      pagePath: m.page_path,
      model: m.model,
      createdAt: m.created_at,
    })),
  });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return privateAiJson({ message: "Sign in required." }, { status: 401 });

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return privateAiJson({ message: "Invalid session id." }, { status: 400 });
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("ai_chat_sessions")
    .delete()
    .eq("id", id)
    .eq("user_id", user.userId);

  if (error) return privateAiJson({ message: "Could not delete chat session." }, { status: 503 });
  return privateAiJson({ ok: true });
}
