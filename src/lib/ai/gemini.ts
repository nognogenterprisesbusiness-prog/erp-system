export type GeminiTurn = {
  role: "user" | "model";
  text: string;
};

export type GeminiStreamChunk = {
  delta: string;
  model: string;
};

export class GeminiApiError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = "GeminiApiError";
    this.status = status;
    this.retryable = retryable;
  }
}

export function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function getGeminiModelCandidates(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  const candidates = [configured, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"].filter(
    (m): m is string => Boolean(m && /^[a-z0-9._-]+$/i.test(m))
  );
  return [...new Set(candidates)];
}

/**
 * Extracts text delta from a single Gemini SSE `data: ...` payload line.
 */
export function parseGeminiSseLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;

  try {
    const parsed = JSON.parse(payload) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string; thought?: boolean }>;
        };
      }>;
    };
    const parts = parsed.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return null;
    const text = parts
      .filter((part) => typeof part?.text === "string" && !part.thought)
      .map((part) => part.text as string)
      .join("");
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

async function openGeminiStream(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  history: readonly GeminiTurn[];
  signal?: AbortSignal;
}): Promise<Response> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:streamGenerateContent?alt=sse`;
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), 30_000);
  const combinedSignal = params.signal ? AbortSignal.any([params.signal, timeoutController.signal]) : timeoutController.signal;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": params.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: params.systemPrompt }],
        },
        contents: params.history.map((turn) => ({
          role: turn.role,
          parts: [{ text: turn.text }],
        })),
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 900,
          topP: 0.9,
        },
      }),
      signal: combinedSignal,
    });

    if (!response.ok) {
      let detail = `Gemini returned HTTP ${response.status}`;
      try {
        const errJson = (await response.json()) as { error?: { message?: string } };
        if (errJson?.error?.message) detail = errJson.error.message;
      } catch {
        // Ignore JSON parse error on error bodies.
      }
      const retryable = response.status === 429 || response.status === 503 || response.status === 500 || response.status === 404;
      throw new GeminiApiError(detail, response.status, retryable);
    }

    if (!response.body) {
      throw new GeminiApiError("Gemini returned an empty stream.", 502, true);
    }

    return response;
  } finally {
    clearTimeout(timer);
  }
}

export async function* streamGeminiGuide(params: {
  apiKey: string;
  systemPrompt: string;
  history: readonly GeminiTurn[];
  signal?: AbortSignal;
}): AsyncGenerator<GeminiStreamChunk> {
  const models = getGeminiModelCandidates();
  let lastError: unknown = null;

  for (const model of models) {
    let response: Response;
    try {
      response = await openGeminiStream({
        apiKey: params.apiKey,
        model,
        systemPrompt: params.systemPrompt,
        history: params.history,
        signal: params.signal,
      });
    } catch (error) {
      lastError = error;
      if (params.signal?.aborted) throw error;
      if (error instanceof GeminiApiError && error.retryable) continue;
      throw error;
    }

    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let yieldedAny = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const delta = parseGeminiSseLine(line);
          if (delta) {
            yieldedAny = true;
            yield { delta, model };
          }
        }
      }
      if (buffer.trim()) {
        const delta = parseGeminiSseLine(buffer);
        if (delta) {
          yieldedAny = true;
          yield { delta, model };
        }
      }
      if (yieldedAny) return;
    } finally {
      reader.releaseLock();
    }
  }

  throw lastError instanceof Error ? lastError : new GeminiApiError("Gemini service unavailable.", 503, true);
}
