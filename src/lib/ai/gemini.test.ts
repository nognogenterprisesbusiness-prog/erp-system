import test from "node:test";
import assert from "node:assert/strict";
import { getGeminiModelCandidates, parseGeminiSseLine } from "./gemini";

test("parseGeminiSseLine extracts visible text deltas and ignores thought/non-data lines", () => {
  assert.equal(parseGeminiSseLine(""), null);
  assert.equal(parseGeminiSseLine("event: message"), null);
  assert.equal(parseGeminiSseLine("data: [DONE]"), null);
  assert.equal(parseGeminiSseLine("data: {broken"), null);

  const normalLine = `data: ${JSON.stringify({
    candidates: [{ content: { parts: [{ text: "Open [Projects](/projects)" }] } }],
  })}`;
  assert.equal(parseGeminiSseLine(normalLine), "Open [Projects](/projects)");

  const withThought = `data: ${JSON.stringify({
    candidates: [
      {
        content: {
          parts: [
            { text: "internal reasoning", thought: true },
            { text: "Visible step 1" },
          ],
        },
      },
    ],
  })}`;
  assert.equal(parseGeminiSseLine(withThought), "Visible step 1");
});

test("getGeminiModelCandidates returns deduplicated free-tier model chain", () => {
  const models = getGeminiModelCandidates();
  assert.ok(models.length >= 2);
  assert.equal(new Set(models).size, models.length);
  assert.ok(models.includes("gemini-2.5-flash"));
});
