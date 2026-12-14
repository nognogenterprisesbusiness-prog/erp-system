import { getGeminiApiKey, getGeminiModelCandidates } from "@/lib/ai/gemini";
import { getApiUser, privateAiJson } from "@/lib/ai/server";

export const dynamic = "force-dynamic";

/**
 * Admin-only diagnostic endpoint to verify Gemini API key & reachable Flash models on this deployment.
 * Never exposes the API key itself.
 */
export async function GET() {
  const user = await getApiUser();
  if (!user || !user.roles.includes("admin")) {
    return privateAiJson({ message: "Admin access required." }, { status: 403 });
  }

  const rawKey = process.env.GEMINI_API_KEY ?? "";
  const apiKey = getGeminiApiKey();
  const candidates = getGeminiModelCandidates();

  if (!apiKey) {
    return privateAiJson({
      ok: false,
      hasKey: false,
      configuredModel: process.env.GEMINI_MODEL ?? null,
      candidates,
      message: "GEMINI_API_KEY is not set in this environment.",
    });
  }

  const keyInfo = {
    hasKey: true,
    length: apiKey.length,
    startsWithAIza: apiKey.startsWith("AIza"),
    hadSurroundingNoise: rawKey !== apiKey,
    configuredModel: process.env.GEMINI_MODEL ?? null,
    candidates,
  };

  try {
    const modelsRes = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=50", {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(10_000),
    });

    if (!modelsRes.ok) {
      let detail = `HTTP ${modelsRes.status}`;
      try {
        const body = (await modelsRes.json()) as { error?: { message?: string } };
        if (body?.error?.message) detail = body.error.message;
      } catch {
        // Ignore parse error.
      }
      return privateAiJson({
        ok: false,
        ...keyInfo,
        modelsHttpStatus: modelsRes.status,
        error: detail.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[redacted]"),
      });
    }

    const modelsData = (await modelsRes.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const availableFlashModels = (modelsData.models ?? [])
      .filter(
        (m) =>
          typeof m.name === "string" &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent") &&
          /flash/i.test(m.name)
      )
      .map((m) => m.name!.replace(/^models\//, ""))
      .slice(0, 15);

    const probeModel = candidates.find((c) => availableFlashModels.includes(c)) ?? availableFlashModels[0] ?? candidates[0];
    const genRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(probeModel)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with OK only." }] }],
          generationConfig: { maxOutputTokens: 16 },
        }),
        signal: AbortSignal.timeout(12_000),
      }
    );

    if (!genRes.ok) {
      let detail = `HTTP ${genRes.status}`;
      try {
        const body = (await genRes.json()) as { error?: { message?: string } };
        if (body?.error?.message) detail = body.error.message;
      } catch {
        // Ignore parse error.
      }
      return privateAiJson({
        ok: false,
        ...keyInfo,
        availableFlashModels,
        probeModel,
        generateHttpStatus: genRes.status,
        error: detail.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[redacted]"),
      });
    }

    return privateAiJson({
      ok: true,
      ...keyInfo,
      availableFlashModels,
      probeModel,
      generateHttpStatus: genRes.status,
    });
  } catch (error) {
    return privateAiJson({
      ok: false,
      ...keyInfo,
      error: error instanceof Error ? `${error.name}: ${error.message}` : "Unknown fetch error",
    });
  }
}
