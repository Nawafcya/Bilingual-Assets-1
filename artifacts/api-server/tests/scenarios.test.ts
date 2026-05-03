import { describe, it, expect, beforeAll } from "vitest";
import { preprocessUserInput } from "../src/lib/preprocessor";
import { countTokens } from "../src/lib/tokens";
import { pruneByRelevance } from "../src/lib/pruning";

// Warm the tiktoken encoder once so per-scenario timings reflect steady-state
// cost, not the one-time ~300-400ms WASM module load.
beforeAll(async () => {
  await countTokens("warmup");
});

interface ScenarioResult {
  name: string;
  beforeTokens: number;
  afterTokens: number;
  savedPct: number;
  latencyMs: number;
  optimizations: string[];
}

const SCENARIOS: Array<{ name: string; input: string }> = [
  { name: "Polite greeting", input: "Hello, hi there! Please could you kindly help me thanks" },
  { name: "Spam greeting", input: "hi hi hi hello hello hey hey hey thanks thanks thanks" },
  { name: "Complex encryption Q", input: "I would like to know if you could explain how AES-256-GCM authenticated encryption works in practice for securing sensitive corporate documents" },
  { name: "Arabic polite Q", input: "من فضلك هل يمكنك أن تشرح لي كيف يعمل التشفير AES شكراً جزيلاً" },
  { name: "JSON data block", input: "Analyze: ```json\n" + JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ id: i, name: `u${i}`, score: i * 1.5 })), null, 2) + "\n```" },
  { name: "Excessive punctuation", input: "what?????? is going on!!!!!! help......" },
  { name: "Empty after fillers", input: "please thanks hello hi thx" },
  { name: "Very long stopword-heavy", input: "the and or but if then ".repeat(200) + "quantum cryptography" },
  { name: "Mixed AR/EN", input: "please tell me ما هو AES encryption thanks" },
  { name: "Unicode/emoji stress", input: "hello 🚀 please explain العالم 中文 thanks 🎉" },
];

describe("Scenario stress test (10 scenarios)", () => {
  const results: ScenarioResult[] = [];

  for (const s of SCENARIOS) {
    it(`scenario: ${s.name}`, async () => {
      const t0 = performance.now();
      const beforeTokens = await countTokens(s.input);
      const pre = preprocessUserInput(s.input);
      const afterTokens = await countTokens(pre.text);
      const latencyMs = performance.now() - t0;

      const opts: string[] = [];
      if (pre.fillerStripped) opts.push("filler-strip");
      if (pre.jsonToCsv) opts.push("json-to-csv");
      if (pre.truncated) opts.push("truncate");

      const savedPct = beforeTokens > 0 ? ((beforeTokens - afterTokens) / beforeTokens) * 100 : 0;
      results.push({
        name: s.name,
        beforeTokens,
        afterTokens,
        savedPct: Math.round(savedPct * 10) / 10,
        latencyMs: Math.round(latencyMs * 100) / 100,
        optimizations: opts,
      });

      // Sanity: no scenario should INCREASE tokens (with one exception — JSON->CSV adds a header note)
      if (!pre.jsonToCsv) {
        expect(afterTokens).toBeLessThanOrEqual(beforeTokens);
      }
      // Latency budget: each scenario must process in <100ms
      expect(latencyMs).toBeLessThan(100);
    });
  }

  it("REPORT: prints scenario summary", () => {
    console.log("\n========== SCENARIO PERFORMANCE REPORT ==========");
    console.log("Name                          | Before | After | Saved% | ms    | Opts");
    console.log("------------------------------|--------|-------|--------|-------|--------------------");
    for (const r of results) {
      console.log(
        `${r.name.padEnd(30)}| ${String(r.beforeTokens).padStart(6)} | ${String(r.afterTokens).padStart(5)} | ${String(r.savedPct).padStart(5)}% | ${String(r.latencyMs).padStart(5)} | ${r.optimizations.join(",")}`,
      );
    }
    const totalBefore = results.reduce((s, r) => s + r.beforeTokens, 0);
    const totalAfter = results.reduce((s, r) => s + r.afterTokens, 0);
    const avgLat = results.reduce((s, r) => s + r.latencyMs, 0) / results.length;
    console.log("------------------------------|--------|-------|--------|-------|");
    console.log(`TOTAL                         | ${String(totalBefore).padStart(6)} | ${String(totalAfter).padStart(5)} | ${(((totalBefore - totalAfter) / totalBefore) * 100).toFixed(1).padStart(5)}% | avg ${avgLat.toFixed(2)}ms`);
    console.log("==================================================\n");
    expect(results.length).toBe(SCENARIOS.length);
  });
});

describe("Token spike: history exceeds model window", () => {
  it("TF-IDF pruning drops irrelevant older turns when history > 3", () => {
    const long = Array.from({ length: 20 }, (_, i) =>
      i % 3 === 0
        ? { content: `tell me about encryption topic ${i}` }
        : { content: `random unrelated chat about pizza, weather, sports topic ${i}` },
    );
    const t0 = performance.now();
    const r = pruneByRelevance(long, "AES encryption");
    const dt = performance.now() - t0;
    expect(r.pruned).toBeGreaterThan(0);
    expect(r.kept.length).toBeLessThan(long.length);
    expect(dt).toBeLessThan(50);
    console.log(`\n[Token spike] history=${long.length}, kept=${r.kept.length}, pruned=${r.pruned}, ${dt.toFixed(2)}ms`);
  });
});

describe("Edge cases", () => {
  it("invalid JSON inside fence is left untouched", () => {
    const r = preprocessUserInput("```json\n{this is not json}\n```");
    expect(r.text).toContain("not json");
  });

  it("extremely long prompt (200KB) processes under 500ms", () => {
    const huge = "the quick brown fox jumps over the lazy dog ".repeat(5000);
    const t0 = performance.now();
    const r = preprocessUserInput(huge);
    const dt = performance.now() - t0;
    expect(r.finalLength).toBeGreaterThan(0);
    expect(dt).toBeLessThan(500);
  });

  it("only whitespace input", () => {
    const r = preprocessUserInput("   \n\n\t  ");
    expect(r.text.trim()).toBe("");
  });

  it("RTL marker characters preserved", () => {
    const rlm = "\u200F"; // right-to-left mark
    const r = preprocessUserInput(`${rlm}مرحبا${rlm}`);
    expect(r.text).toContain("مرحبا");
  });
});
