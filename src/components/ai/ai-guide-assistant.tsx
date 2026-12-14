"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Add01Icon,
  AiChat02Icon,
  ArrowUpRight01Icon,
  BookOpen01Icon,
  Cancel01Icon,
  Clock01Icon,
  Compass01Icon,
  Delete02Icon,
  MaximizeScreenIcon,
  MinimizeScreenIcon,
  SentIcon,
  SparklesIcon,
  StopCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { AppRole } from "@/types/database";
import { getSuggestedQuestionsForRoles, type GuideLink } from "@/lib/ai/knowledge";
import { isAllowedGuideHref } from "@/lib/ai/links";
import { GuideMarkdown } from "@/components/ai/guide-markdown";
import { cn } from "@/lib/utils";

type ChatSessionSummary = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  links: GuideLink[];
  createdAt?: string;
  streaming?: boolean;
};

type QuotaInfo = {
  userMinuteRemaining: number;
  userMinuteLimit: number;
  userDayRemaining: number;
  userDayLimit: number;
  globalDayRemaining: number;
  globalDayLimit: number;
  resetAt: string | null;
};

function formatShortTime(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return date.toLocaleDateString("en-PH", { month: "short", day: "numeric" });
}

function ThinkingIndicator() {
  return (
    <div className="flex items-center gap-2.5 py-1 text-xs font-medium text-slate-500">
      <span className="flex items-center gap-1" aria-hidden>
        <span className="size-1.5 rounded-full bg-cyan-600 animate-bounce [animation-delay:0ms]" />
        <span className="size-1.5 rounded-full bg-cyan-600 animate-bounce [animation-delay:140ms]" />
        <span className="size-1.5 rounded-full bg-cyan-600 animate-bounce [animation-delay:280ms]" />
      </span>
      <span>Checking Nognog guides…</span>
    </div>
  );
}

export function AiGuideAssistant({
  userName,
  roleLabel,
  roles,
}: {
  userName: string;
  roleLabel: string;
  roles: readonly AppRole[];
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [historyAvailable, setHistoryAvailable] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const hasLoadedInitial = useRef(false);

  const firstName = useMemo(() => userName.trim().split(/\s+/)[0] || "there", [userName]);
  const starterQuestions = useMemo(() => getSuggestedQuestionsForRoles(roles), [roles]);

  // Auto-resize composer cleanly from 1 line up to 136px without showing stray scrollbars.
  const syncTextareaHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxHeight = 136;
    const nextHeight = Math.min(el.scrollHeight, maxHeight);
    el.style.height = `${Math.max(36, nextHeight)}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    syncTextareaHeight();
  }, [input, open, expanded, syncTextareaHeight]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages, scrollToBottom]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  // Global keyboard shortcut: Ctrl+/ or Cmd+/ toggles the AI Guide drawer.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "/") {
        event.preventDefault();
        setOpen((prev) => !prev);
      } else if (event.key === "Escape" && open) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const response = await fetch("/api/ai/sessions", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as {
        sessions?: ChatSessionSummary[];
        historyAvailable?: boolean;
        quota?: QuotaInfo;
      };
      if (Array.isArray(data.sessions)) setSessions(data.sessions);
      if (typeof data.historyAvailable === "boolean") setHistoryAvailable(data.historyAvailable);
      if (data.quota) setQuota(data.quota);
    } catch {
      // Ignore transient load error; user can still chat.
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      if (!hasLoadedInitial.current) {
        hasLoadedInitial.current = true;
        void loadSessions();
      } else {
        void loadSessions();
      }
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open, loadSessions]);

  const openSession = useCallback(async (sessionId: string) => {
    abortRef.current?.abort();
    setStreaming(false);
    setErrorBanner(null);
    setActiveSessionId(sessionId);
    setShowHistory(false);
    setLoadingMessages(true);
    try {
      const response = await fetch(`/api/ai/sessions/${encodeURIComponent(sessionId)}`, { cache: "no-store" });
      if (!response.ok) {
        setErrorBanner("Could not load that chat history. Try again.");
        return;
      }
      const data = (await response.json()) as {
        messages?: Array<{ id: string; role: "user" | "assistant"; content: string; links?: GuideLink[]; createdAt?: string }>;
      };
      setMessages(
        (data.messages ?? []).map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          links: Array.isArray(m.links) ? m.links.filter((l) => l && typeof l.href === "string" && isAllowedGuideHref(l.href, roles)) : [],
          createdAt: m.createdAt,
        }))
      );
    } catch {
      setErrorBanner("Could not load that chat history. Check your connection.");
    } finally {
      setLoadingMessages(false);
    }
  }, [roles]);

  const deleteSession = useCallback(async (sessionId: string) => {
    try {
      const response = await fetch(`/api/ai/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
      if (!response.ok) return;
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
        setMessages([]);
      }
    } catch {
      // Ignore transient network error.
    }
  }, [activeSessionId]);

  const startNewChat = useCallback(() => {
    abortRef.current?.abort();
    setStreaming(false);
    setActiveSessionId(null);
    setMessages([]);
    setErrorBanner(null);
    setShowHistory(false);
    window.setTimeout(() => inputRef.current?.focus(), 40);
  }, []);

  const stopStreaming = useCallback(() => {
    abortRef.current?.abort();
    setStreaming(false);
    setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
  }, []);

  const sendMessage = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question || streaming || cooldownSeconds > 0) return;

      setErrorBanner(null);
      setInput("");
      setShowHistory(false);

      const userTempId = `u-${Date.now()}`;
      const assistantTempId = `a-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        { id: userTempId, role: "user", content: question, links: [], createdAt: new Date().toISOString() },
        { id: assistantTempId, role: "assistant", content: "", links: [], streaming: true },
      ]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const response = await fetch("/api/ai/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: activeSessionId ?? undefined,
            message: question,
            currentPath: pathname,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          let errMessage = "Could not reach Nognog Guide. Please try again.";
          try {
            const errJson = (await response.json()) as {
              message?: string;
              retryAfterSeconds?: number;
              quota?: QuotaInfo;
            };
            if (errJson.message) errMessage = errJson.message;
            if (errJson.quota) setQuota(errJson.quota);
            if (response.status === 429 && typeof errJson.retryAfterSeconds === "number" && errJson.retryAfterSeconds > 0) {
              setCooldownSeconds(Math.min(errJson.retryAfterSeconds, 120));
            }
          } catch {
            // Keep default error message.
          }
          setErrorBanner(errMessage);
          setMessages((prev) => prev.filter((m) => m.id !== assistantTempId && m.id !== userTempId));
          setInput(question);
          setStreaming(false);
          return;
        }

        if (!response.body) {
          setErrorBanner("Empty response from Nognog Guide.");
          setMessages((prev) => prev.filter((m) => m.id !== assistantTempId));
          setStreaming(false);
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        const handleSseBlock = (block: string) => {
          let eventName = "message";
          const dataLines: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length === 0) return;

          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;
          } catch {
            return;
          }

          if (eventName === "meta") {
            const nextSessionId = typeof payload.sessionId === "string" ? payload.sessionId : null;
            const nextTitle = typeof payload.sessionTitle === "string" ? payload.sessionTitle : question.slice(0, 72);
            if (nextSessionId) {
              setActiveSessionId(nextSessionId);
              setSessions((prev) => {
                const nowIso = new Date().toISOString();
                const exists = prev.some((s) => s.id === nextSessionId);
                if (exists) {
                  return [
                    { ...(prev.find((s) => s.id === nextSessionId)!), title: nextTitle, updated_at: nowIso },
                    ...prev.filter((s) => s.id !== nextSessionId),
                  ];
                }
                return [{ id: nextSessionId, title: nextTitle, created_at: nowIso, updated_at: nowIso }, ...prev];
              });
            }
            if (payload.quota && typeof payload.quota === "object") {
              setQuota(payload.quota as QuotaInfo);
            }
          } else if (eventName === "chunk") {
            const text = typeof payload.text === "string" ? payload.text : "";
            if (!text) return;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantTempId ? { ...m, content: m.content + text } : m))
            );
          } else if (eventName === "done") {
            const finalContent = typeof payload.content === "string" ? payload.content : undefined;
            const finalLinks = Array.isArray(payload.links)
              ? (payload.links as GuideLink[]).filter((l) => l && typeof l.href === "string" && isAllowedGuideHref(l.href, roles))
              : [];
            const savedId = typeof payload.messageId === "string" ? payload.messageId : assistantTempId;
            if (payload.quota && typeof payload.quota === "object") {
              setQuota(payload.quota as QuotaInfo);
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantTempId
                  ? {
                      ...m,
                      id: savedId,
                      content: finalContent ?? m.content,
                      links: finalLinks,
                      streaming: false,
                      createdAt: new Date().toISOString(),
                    }
                  : m
              )
            );
          } else if (eventName === "error") {
            const msg = typeof payload.message === "string" ? payload.message : "Something went wrong.";
            setErrorBanner(msg);
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() ?? "";
          for (const part of parts) {
            if (part.trim()) handleSseBlock(part);
          }
        }
        if (buffer.trim()) handleSseBlock(buffer);
      } catch (error) {
        if ((error as { name?: string })?.name !== "AbortError") {
          setErrorBanner("Connection interrupted while streaming the guide. Please try again.");
        }
      } finally {
        setStreaming(false);
        setMessages((prev) => prev.map((m) => (m.streaming ? { ...m, streaming: false } : m)));
        abortRef.current = null;
      }
    },
    [activeSessionId, cooldownSeconds, pathname, roles, streaming]
  );

  const handleCloseAfterNavigate = useCallback(() => {
    setOpen(false);
  }, []);

  return (
    <>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Nognog AI Guide (Ctrl + /)"
          title="Ask Nognog AI Guide (Ctrl + /)"
          className="fixed bottom-4 right-4 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-[#07152d] px-4 text-sm font-semibold text-white shadow-lg ring-1 ring-cyan-400/30 transition-all hover:-translate-y-0.5 hover:bg-[#0d2347] hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 sm:bottom-6 sm:right-6 sm:h-13 sm:px-5 print:hidden"
        >
          <span className="grid size-7 place-items-center rounded-full bg-cyan-400/20 text-cyan-300">
            <HugeiconsIcon icon={SparklesIcon} size={17} strokeWidth={2} className="shrink-0" />
          </span>
          <span className="hidden sm:inline">Ask AI Guide</span>
          <span className="sm:hidden">AI</span>
        </button>
      ) : null}

      {open ? (
        <div
          className={cn(
            "fixed inset-0 z-50 flex sm:p-5 print:hidden",
            expanded ? "items-center justify-center" : "items-end justify-end"
          )}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-guide-drawer-title"
        >
          <button
            type="button"
            aria-label="Close AI Guide"
            onClick={() => setOpen(false)}
            className="fixed inset-0 bg-[#061228]/35 backdrop-blur-[1px] transition-opacity"
          />

          <section
            className={cn(
              "relative z-10 flex h-full w-full flex-col overflow-hidden border border-slate-200 bg-white shadow-2xl transition-all duration-200 sm:rounded-2xl",
              expanded
                ? "sm:h-[min(860px,calc(100svh-3rem))] sm:max-w-[900px]"
                : "sm:h-[min(680px,calc(100svh-2.5rem))] sm:max-w-[440px]"
            )}
          >
            {/* Header */}
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-[#07152d] px-4 py-3.5 text-white">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/30">
                  <HugeiconsIcon icon={AiChat02Icon} size={20} strokeWidth={1.8} />
                </span>
                <div className="min-w-0">
                  <h2 id="ai-guide-drawer-title" className="truncate text-sm font-semibold text-white">
                    Nognog AI Guide
                  </h2>
                  <p className="truncate text-[11px] text-slate-300">
                    Step-by-step ERP helper · {roleLabel}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShowHistory((prev) => !prev)}
                  title="Chat history"
                  aria-label="Toggle chat history"
                  aria-pressed={showHistory}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400",
                    showHistory ? "bg-cyan-400/20 text-cyan-200" : "text-slate-300 hover:bg-white/10 hover:text-white"
                  )}
                >
                  <HugeiconsIcon icon={Clock01Icon} size={15} />
                  <span>History</span>
                  {sessions.length > 0 ? (
                    <span className="rounded-full bg-white/15 px-1.5 py-0.2 text-[10px] font-semibold text-white">
                      {sessions.length}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  onClick={startNewChat}
                  title="Start a new chat"
                  aria-label="Start a new chat"
                  className="grid size-8 place-items-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                >
                  <HugeiconsIcon icon={Add01Icon} size={16} />
                </button>

                <button
                  type="button"
                  onClick={() => setExpanded((prev) => !prev)}
                  title={expanded ? "Restore compact size" : "Expand window"}
                  aria-label={expanded ? "Restore compact size" : "Expand window"}
                  aria-pressed={expanded}
                  className="hidden size-8 place-items-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 sm:grid"
                >
                  <HugeiconsIcon icon={expanded ? MinimizeScreenIcon : MaximizeScreenIcon} size={16} />
                </button>

                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close AI Guide"
                  className="grid size-8 place-items-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                >
                  <HugeiconsIcon icon={Cancel01Icon} size={17} />
                </button>
              </div>
            </header>

            {/* Quota & quick links bar */}
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-600">
              <span className="truncate">
                {quota
                  ? `${quota.userDayRemaining} of ${quota.userDayLimit} questions left today · ${quota.userMinuteLimit}/min max`
                  : "Powered by Gemini · Grounded in Nognog Manual"}
              </span>
              <a
                href="/manual"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-semibold text-cyan-700 hover:underline"
              >
                <HugeiconsIcon icon={BookOpen01Icon} size={13} />
                <span>Manual</span>
              </a>
            </div>

            {/* Body: side-by-side History + Chat when expanded, or switchable view when compact */}
            <div className="flex min-h-0 flex-1 overflow-hidden">
              {showHistory ? (
                <aside
                  aria-label="Chat history"
                  className={cn(
                    "dialog-scroll overflow-y-auto p-4",
                    expanded
                      ? "w-full shrink-0 border-r border-slate-200 bg-slate-50/50 md:w-72"
                      : "w-full flex-1"
                  )}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">Your chat history</h3>
                    <button
                      type="button"
                      onClick={startNewChat}
                      className="inline-flex items-center gap-1 rounded-full bg-[#07152d] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0d2347]"
                    >
                      <HugeiconsIcon icon={Add01Icon} size={13} />
                      <span>New chat</span>
                    </button>
                  </div>

                  {!historyAvailable ? (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                      Chat history storage is not initialized on this database yet. Apply the AI assistant SQL migration to save conversations across sessions.
                    </p>
                  ) : loadingSessions ? (
                    <div className="space-y-2">
                      {[1, 2, 3].map((k) => (
                        <div key={k} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                      ))}
                    </div>
                  ) : sessions.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 p-6 text-center">
                      <HugeiconsIcon icon={Clock01Icon} size={24} className="mx-auto text-slate-400" />
                      <p className="mt-2 text-sm font-medium text-slate-700">No saved chats yet</p>
                      <p className="mt-1 text-xs text-slate-500">Ask a question and your conversation will automatically appear here.</p>
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {sessions.map((session) => {
                        const isActive = session.id === activeSessionId;
                        return (
                          <li
                            key={session.id}
                            className={cn(
                              "group flex items-center gap-2 rounded-xl border p-3 transition-colors",
                              isActive
                                ? "border-cyan-600 bg-cyan-50/60"
                                : "border-slate-200 bg-white hover:border-cyan-500/60 hover:bg-slate-50"
                            )}
                          >
                            <button
                              type="button"
                              onClick={() => void openSession(session.id)}
                              className="min-w-0 flex-1 text-left focus-visible:outline-none"
                            >
                              <p className="truncate text-sm font-medium text-slate-900">{session.title}</p>
                              <p className="mt-0.5 text-[11px] text-slate-500">{formatShortTime(session.updated_at)}</p>
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteSession(session.id)}
                              aria-label={`Delete chat "${session.title}"`}
                              title="Delete chat"
                              className="grid size-8 shrink-0 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                            >
                              <HugeiconsIcon icon={Delete02Icon} size={15} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </aside>
              ) : null}

              {!showHistory || expanded ? (
                <div className={cn("flex min-w-0 flex-1 flex-col", showHistory && expanded && "hidden md:flex")}>
                  <div ref={scrollRef} className="dialog-scroll flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                    {loadingMessages ? (
                      <div className="space-y-3">
                        <div className="ml-auto h-10 w-3/4 rounded-2xl bg-slate-100 animate-pulse" />
                        <div className="h-28 w-11/12 rounded-2xl bg-slate-100 animate-pulse" />
                      </div>
                    ) : messages.length === 0 ? (
                      <div className={cn("space-y-5 py-2", expanded && "mx-auto max-w-2xl py-6")}>
                        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
                          <div className="flex items-center gap-2 text-cyan-700">
                            <HugeiconsIcon icon={Compass01Icon} size={18} />
                            <span className="text-xs font-semibold uppercase tracking-[0.1em]">Interactive ERP Guide</span>
                          </div>
                          <h3 className="mt-2 text-base font-semibold text-slate-900">
                            Hi {firstName}, how can I help?
                          </h3>
                          <p className="mt-1 text-xs leading-5 text-slate-600 sm:text-sm sm:leading-6">
                            Ask how to do anything in Nognog — checking budgets, requesting materials, receiving deliveries, payroll, or mobile workflows. I&apos;ll give you exact steps and direct links to the right page.
                          </p>
                        </div>

                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">
                            Suggested for {roleLabel}
                          </p>
                          <div className={cn("mt-2.5 grid gap-2", expanded && "sm:grid-cols-2")}>
                            {starterQuestions.map((question) => (
                              <button
                                key={question}
                                type="button"
                                disabled={streaming || cooldownSeconds > 0}
                                onClick={() => void sendMessage(question)}
                                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-cyan-600 hover:bg-cyan-50/50 hover:text-slate-900 disabled:opacity-50"
                              >
                                <span>{question}</span>
                                <HugeiconsIcon icon={ArrowUpRight01Icon} size={15} className="shrink-0 text-cyan-700" />
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className={cn("space-y-4", expanded && "mx-auto max-w-3xl")}>
                        {messages.map((message) =>
                          message.role === "user" ? (
                            <div key={message.id} className="flex justify-end">
                              <div className="max-w-[85%] rounded-2xl rounded-br-md bg-[#07152d] px-3.5 py-2.5 text-[13.5px] leading-6 text-white shadow-sm">
                                {message.content}
                              </div>
                            </div>
                          ) : (
                            <div key={message.id} className="flex items-start gap-2.5">
                              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-cyan-50 text-cyan-700 ring-1 ring-cyan-600/15">
                                <HugeiconsIcon icon={SparklesIcon} size={15} />
                              </span>
                              <div className="min-w-0 flex-1 space-y-2.5 rounded-2xl rounded-tl-md border border-slate-200 bg-white px-3.5 py-3 shadow-xs">
                                {message.streaming && !message.content ? (
                                  <ThinkingIndicator />
                                ) : (
                                  <GuideMarkdown
                                    content={message.content}
                                    roles={roles}
                                    streaming={Boolean(message.streaming)}
                                    onNavigate={handleCloseAfterNavigate}
                                  />
                                )}

                                {!message.streaming && message.links.length > 0 ? (
                                  <div className="border-t border-slate-200 pt-2.5">
                                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                                      Go directly to
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {message.links.map((link) => {
                                        const isNewTab = link.href.startsWith("/manual") || link.href.startsWith("/training");
                                        const pillClass =
                                          "inline-flex items-center gap-1.5 rounded-lg border border-cyan-600/30 bg-cyan-50/70 px-2.5 py-1.5 text-xs font-semibold text-cyan-800 transition-colors hover:border-cyan-600 hover:bg-cyan-100/80";
                                        return isNewTab ? (
                                          <a
                                            key={link.href}
                                            href={link.href}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title={link.description}
                                            className={pillClass}
                                          >
                                            <span>{link.label}</span>
                                            <HugeiconsIcon icon={ArrowUpRight01Icon} size={13} />
                                          </a>
                                        ) : (
                                          <Link
                                            key={link.href}
                                            href={link.href}
                                            title={link.description}
                                            onClick={handleCloseAfterNavigate}
                                            className={pillClass}
                                          >
                                            <span>{link.label}</span>
                                            <HugeiconsIcon icon={ArrowUpRight01Icon} size={13} />
                                          </Link>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>

                  {/* Error / Rate-limit banner */}
                  {errorBanner ? (
                    <div className="mx-4 mb-2 flex items-start justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                      <span>{errorBanner}</span>
                      <button
                        type="button"
                        onClick={() => setErrorBanner(null)}
                        aria-label="Dismiss notice"
                        className="shrink-0 text-amber-700 hover:text-amber-900"
                      >
                        <HugeiconsIcon icon={Cancel01Icon} size={14} />
                      </button>
                    </div>
                  ) : null}

                  {/* Composer */}
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void sendMessage(input);
                    }}
                    className="shrink-0 border-t border-slate-200 bg-white px-3.5 py-3"
                  >
                    <div
                      className={cn(
                        "flex items-end gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-2.5 py-2 transition-colors focus-within:border-cyan-600 focus-within:ring-2 focus-within:ring-cyan-600/15",
                        expanded && "mx-auto max-w-3xl"
                      )}
                    >
                      <textarea
                        ref={inputRef}
                        rows={1}
                        maxLength={1000}
                        value={input}
                        onChange={(event) => setInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.shiftKey) {
                            event.preventDefault();
                            void sendMessage(input);
                          }
                        }}
                        placeholder={
                          cooldownSeconds > 0
                            ? `Rate limit cooldown (${cooldownSeconds}s)…`
                            : "Ask how to use Nognog (e.g. Check budget)…"
                        }
                        disabled={streaming}
                        className="dialog-scroll min-h-[36px] flex-1 resize-none overflow-hidden border-0 bg-transparent px-1.5 py-1.5 text-sm leading-5 text-slate-900 shadow-none outline-none placeholder:text-slate-400 focus:outline-none disabled:opacity-60"
                      />

                      {streaming ? (
                        <button
                          type="button"
                          onClick={stopStreaming}
                          aria-label="Stop generating"
                          title="Stop generating"
                          className="grid size-9 shrink-0 place-items-center rounded-xl bg-red-50 text-red-700 transition-colors hover:bg-red-100"
                        >
                          <HugeiconsIcon icon={StopCircleIcon} size={18} />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={!input.trim() || cooldownSeconds > 0}
                          aria-label="Send question"
                          className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#07152d] text-white transition-colors hover:bg-[#0d2347] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <HugeiconsIcon icon={SentIcon} size={17} />
                        </button>
                      )}
                    </div>

                    <div
                      className={cn(
                        "mt-1.5 flex items-center justify-between px-1 text-[11px] text-slate-400",
                        expanded && "mx-auto max-w-3xl"
                      )}
                    >
                      <span>
                        {cooldownSeconds > 0
                          ? `Please wait ${cooldownSeconds}s before asking again`
                          : "Enter to send · Shift+Enter for new line"}
                      </span>
                      {input.length > 750 ? <span>{input.length}/1000</span> : <span>Ctrl + /</span>}
                    </div>
                  </form>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
