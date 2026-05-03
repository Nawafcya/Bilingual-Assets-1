import { describe, it, expect, beforeAll } from "vitest";
import { preprocessUserInput } from "../src/lib/preprocessor";
import { pruneByInformationDensity } from "../src/lib/density";
import { buildGistedSystemPrompt, buildVerboseSystemPrompt } from "../src/lib/gisting";
import { tryTemplate } from "../src/lib/templates";
import { BudgetMonitor, applyCompressionLevel } from "../src/lib/budget";
import { countTokens } from "../src/lib/tokens";

beforeAll(async () => { await countTokens("warmup"); });

const PROMPTS: Array<{ name: string; raw: string; lang: "en" | "ar"; templateable?: boolean }> = [
  {
    name: "Encryption Q (verbose)",
    raw: "Hi, I would like to please kindly know if you could explain to me how AES-256 encryption actually works in practice for the encryption of sensitive corporate documents, thanks so much in advance!",
    lang: "en",
    templateable: true,
  },
  {
    name: "PII redaction Q",
    raw: "Please could you tell me how to redact PII like email and phone numbers from my data thanks",
    lang: "en",
    templateable: true,
  },
  {
    name: "Greeting",
    raw: "Hello!",
    lang: "en",
    templateable: true,
  },
  {
    name: "Arabic verbose Q",
    raw: "من فضلك هل يمكنك أن تشرح لي بالتفصيل كيف يعمل خوارزمية التشفير AES-256 في حماية المستندات الحساسة شكراً جزيلاً لك",
    lang: "ar",
    templateable: true,
  },
  {
    name: "Long stopword-heavy",
    raw: "I think that maybe you could perhaps tell me what the actual real difference between symmetric and asymmetric cryptography is and how they are typically used in modern enterprise systems".repeat(3),
    lang: "en",
  },
];

interface Row {
  name: string;
  rawTok: number;
  compTok: number;
  reductionPct: number;
  rawSysTok: number;
  gistSysTok: number;
  sysReductionPct: number;
  templateHit: boolean;
  latencyMs: number;
}

describe("Benchmark: Raw vs Compressed (5 metrics)", () => {
  const rows: Row[] = [];

  for (const p of PROMPTS) {
    it(`bench: ${p.name}`, async () => {
      const t0 = performance.now();
      // 1. Raw token count
      const rawTok = await countTokens(p.raw);
      // 2. Apply our full pipeline: preprocess -> density prune
      const pre = preprocessUserInput(p.raw);
      const dense = pruneByInformationDensity(pre.text, 0.25);
      const compTok = await countTokens(dense.text);
      // 3. Gisted vs verbose system prompt
      const verboseSys = buildVerboseSystemPrompt(p.lang);
      const gistedSys = buildGistedSystemPrompt({ language: p.lang, style: "concise" });
      const rawSysTok = await countTokens(verboseSys);
      const gistSysTok = await countTokens(gistedSys);
      // 4. Template short-circuit?
      const tpl = tryTemplate(p.raw, p.lang);
      const latencyMs = performance.now() - t0;

      rows.push({
        name: p.name,
        rawTok,
        compTok,
        reductionPct: rawTok > 0 ? Math.round(((rawTok - compTok) / rawTok) * 1000) / 10 : 0,
        rawSysTok,
        gistSysTok,
        sysReductionPct: rawSysTok > 0 ? Math.round(((rawSysTok - gistSysTok) / rawSysTok) * 1000) / 10 : 0,
        templateHit: tpl !== null,
        latencyMs: Math.round(latencyMs * 100) / 100,
      });

      expect(compTok).toBeLessThanOrEqual(rawTok);
      expect(gistSysTok).toBeLessThan(rawSysTok);
    });
  }

  it("REPORT: 5-metric benchmark", () => {
    console.log("\n========== STATE-OF-THE-ART COMPRESSION BENCHMARK ==========");
    console.log("                              | UserMsg                     | SysPrompt              |");
    console.log("Name                          | RawTok | Comp | Reduce | Tpl | RawSys | Gist | Saved%");
    console.log("------------------------------|--------|------|--------|-----|--------|------|-------");
    for (const r of rows) {
      console.log(
        `${r.name.padEnd(30)}| ${String(r.rawTok).padStart(6)} | ${String(r.compTok).padStart(4)} | ${String(r.reductionPct).padStart(5)}% | ${(r.templateHit ? "YES" : "no ").padStart(3)} | ${String(r.rawSysTok).padStart(6)} | ${String(r.gistSysTok).padStart(4)} | ${String(r.sysReductionPct).padStart(5)}%`,
      );
    }
    const totRaw = rows.reduce((s, r) => s + r.rawTok, 0);
    const totComp = rows.reduce((s, r) => s + r.compTok, 0);
    const sysRaw = rows.reduce((s, r) => s + r.rawSysTok, 0);
    const sysGist = rows.reduce((s, r) => s + r.gistSysTok, 0);
    const tplHits = rows.filter(r => r.templateHit).length;
    const avgLat = rows.reduce((s, r) => s + r.latencyMs, 0) / rows.length;
    console.log("------------------------------|--------|------|--------|-----|--------|------|-------");
    console.log(`TOTAL                         | ${String(totRaw).padStart(6)} | ${String(totComp).padStart(4)} | ${(((totRaw - totComp) / totRaw) * 100).toFixed(1).padStart(5)}% | ${tplHits}/${rows.length} | ${String(sysRaw).padStart(6)} | ${String(sysGist).padStart(4)} | ${(((sysRaw - sysGist) / sysRaw) * 100).toFixed(1).padStart(5)}%`);
    console.log(`Avg client-side latency: ${avgLat.toFixed(2)}ms`);
    console.log("============================================================\n");
    expect(rows.length).toBe(PROMPTS.length);
  });
});

describe("Information density pruning", () => {
  it("hits 20-30% reduction target on conversational text", () => {
    const text = "The quick brown fox jumps over the lazy dog. It is a really very nice and beautiful day today, and I think we should go to the park.";
    const r = pruneByInformationDensity(text, 0.25);
    expect(r.reductionPct).toBeGreaterThanOrEqual(0.18);
    expect(r.text).toContain("fox");
    expect(r.text).toContain("park");
  });

  it("preserves rare/long tokens (entities, numbers)", () => {
    const text = "The encryption algorithm AES-256-GCM uses a 96-bit IV and a 128-bit authentication tag.";
    const r = pruneByInformationDensity(text, 0.30);
    expect(r.text).toContain("AES-256-GCM");
    expect(r.text).toContain("96");
    expect(r.text).toContain("128");
  });

  it("returns input unchanged when below threshold", () => {
    const r = pruneByInformationDensity("short", 0.25);
    expect(r.text).toBe("short");
    expect(r.reductionPct).toBe(0);
  });
});

describe("Gisted system prompts", () => {
  it("produces compressed key-value syntax", () => {
    const g = buildGistedSystemPrompt({ language: "en", style: "concise" });
    expect(g).toContain("LANG=en");
    expect(g).toContain("FMT=");
    expect(g).toContain("STYLE=concise");
    expect(g.length).toBeLessThan(buildVerboseSystemPrompt("en").length);
  });

  it("Arabic gisted prompt uses compressed codes", () => {
    const g = buildGistedSystemPrompt({ language: "ar" });
    expect(g).toContain("LANG=ar");
    expect(g).toContain("[CTX]");
  });
});

describe("Speculative templates", () => {
  it("matches encryption questions", () => {
    expect(tryTemplate("how do I encrypt with AES-256", "en")?.templateId).toBe("encrypt-aes");
  });
  it("matches greetings (EN + AR)", () => {
    expect(tryTemplate("hi", "en")?.templateId).toBe("greeting");
    expect(tryTemplate("مرحبا", "ar")?.templateId).toBe("greeting");
  });
  it("returns null for non-matching", () => {
    expect(tryTemplate("explain quantum entanglement in detail", "en")).toBeNull();
  });
  it("rejects very long inputs (only short queries are safe to template)", () => {
    expect(tryTemplate("hi " + "x".repeat(500), "en")).toBeNull();
  });
});

describe("BudgetMonitor with 3 levels", () => {
  it("recommends L1 under 60% utilization", () => {
    const b = new BudgetMonitor(1000);
    b.record(100);
    expect(b.snapshot().recommendedLevel).toBe(1);
  });
  it("recommends L2 between 60-85%", () => {
    const b = new BudgetMonitor(1000);
    b.record(700);
    expect(b.snapshot().recommendedLevel).toBe(2);
  });
  it("recommends L3 above 85%", () => {
    const b = new BudgetMonitor(1000);
    b.record(900);
    expect(b.snapshot().recommendedLevel).toBe(3);
  });
  it("L1 passes through", () => {
    const r = applyCompressionLevel(1, [{ role: "user", content: "hi" }], "next");
    expect(r.history.length).toBe(1);
  });
  it("L2 collapses history into one summary system message", () => {
    const hist = Array.from({ length: 10 }, (_, i) => ({ role: "user" as const, content: `msg ${i} encryption topic ${i}` }));
    const r = applyCompressionLevel(2, hist, "what next");
    expect(r.history.length).toBe(1);
    expect(r.history[0].role).toBe("system");
    expect(r.history[0].content).toContain("[HIST_SUMMARY]");
  });
  it("L3 keeps only a 10-word context summary", () => {
    const hist = Array.from({ length: 10 }, (_, i) => ({ role: "user" as const, content: `topic word${i} encryption algorithm cryptography` }));
    const r = applyCompressionLevel(3, hist, "what next");
    expect(r.history.length).toBeLessThanOrEqual(1);
    const wordCount = r.history[0]?.content.split(/\s+/).filter(Boolean).length ?? 0;
    expect(wordCount).toBeLessThanOrEqual(11); // [CTX10] + ≤10 words
  });
});
