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
  const raw = process.env.GEMINI_API_KEY;
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^["'`]+|["'`]+$/g, "").replace(/[\r\n\t]+/g, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Normalizes conversation turns so Gemini always receives valid alternating user/model turns
 * starting with a user turn.
 */
export function normalizeGeminiHistory(turns: readonly GeminiTurn[]): GeminiTurn[] {
  const normalized: GeminiTurn[] = [];
  for (const turn of turns) {
    const text = turn.text.trim();
    if (!text) continue;
    if (normalized.length === 0 && turn.role !== "user") continue;
    const prev = normalized.at(-1);
    if (prev && prev.role === turn.role) {
      prev.text = `${prev.text}\n\n${text}`;
    } else {
      normalized.push({ role: turn.role, text });
    }
  }
  return normalized;
}

export function getGeminiModelCandidates(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  const candidates = [
    configured,
    "gemini-flash-latest",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-2.0-flash",
  ].filter((m): m is string => Boolean(m && /^[a-z0-9._-]+$/i.test(m)));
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

let cachedDiscoveredModels: { expiresAt: number; models: string[] } | null = null;

async function discoverAvailableFlashModels(apiKey: string): Promise<string[]> {
  if (cachedDiscoveredModels && cachedDiscoveredModels.expiresAt > Date.now()) {
    return cachedDiscoveredModels.models;
  }

  try {
    const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100", {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return [];
    const data = (await response.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const models = (data.models ?? [])
      .filter(
        (m) =>
          typeof m.name === "string" &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent") &&
          /flash/i.test(m.name) &&
          !/image|audio|tts|vision|robotics|computer-use|exp/i.test(m.name)
      )
      .map((m) => m.name!.replace(/^models\//, ""))
      .slice(0, 6);

    cachedDiscoveredModels = { expiresAt: Date.now() + 30 * 60 * 1000, models };
    return models;
  } catch {
    return [];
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
  const timeoutSignal = AbortSignal.timeout(30_000);
  const combinedSignal = params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal;

  const contents = normalizeGeminiHistory(params.history);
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
      contents: contents.map((turn) => ({
        role: turn.role,
        parts: [{ text: turn.text }],
      })),
      generationConfig: {
        temperature: 0.25,
        maxOutputTokens: 2048,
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
}

export async function* streamGeminiGuide(params: {
  apiKey: string;
  systemPrompt: string;
  history: readonly GeminiTurn[];
  signal?: AbortSignal;
}): AsyncGenerator<GeminiStreamChunk> {
  const initialModels = getGeminiModelCandidates();
  const tried = new Set<string>();
  const queue = [...initialModels];
  let discoveredTried = false;
  let lastError: unknown = null;

  while (queue.length > 0) {
    const model = queue.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);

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
      console.error(`[ai-guide] Gemini model "${model}" failed:`, error instanceof Error ? error.message : error);
      if (error instanceof GeminiApiError && error.retryable) {
        if (queue.length === 0 && !discoveredTried) {
          discoveredTried = true;
          const discovered = await discoverAvailableFlashModels(params.apiKey);
          for (const d of discovered) {
            if (!tried.has(d)) queue.push(d);
          }
        }
        continue;
      }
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
      console.error(`[ai-guide] Gemini model "${model}" closed stream with no visible text.`);
    } finally {
      reader.releaseLock();
    }
  }

  throw lastError instanceof Error ? lastError : new GeminiApiError("Gemini service unavailable.", 503, true);
}
