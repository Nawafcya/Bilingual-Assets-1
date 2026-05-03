/**
 * BudgetMonitor — real-time token-cost tracker with three escalating
 * compression levels.
 *
 *   Level 1 (Normal):     basic pruning (filler/whitespace)
 *   Level 2 (Aggressive): summarize all history into one paragraph
 *   Level 3 (Extreme):    drop history; keep only current message + 10-word context summary
 *
 * The level is chosen by comparing live consumption against a budget.
 */

export type CompressionLevel = 1 | 2 | 3;

export interface BudgetSnapshot {
  totalTokensUsed: number;
  budgetTokens: number;
  utilizationPct: number;
  recommendedLevel: CompressionLevel;
}

export class BudgetMonitor {
  private used = 0;
  constructor(private budgetTokens: number = 100_000) {}

  record(tokens: number): void {
    this.used += Math.max(0, tokens);
  }

  reset(): void {
    this.used = 0;
  }

  snapshot(): BudgetSnapshot {
    const utilization = this.budgetTokens > 0 ? this.used / this.budgetTokens : 0;
    let recommendedLevel: CompressionLevel = 1;
    if (utilization >= 0.85) recommendedLevel = 3;
    else if (utilization >= 0.6) recommendedLevel = 2;
    return {
      totalTokensUsed: this.used,
      budgetTokens: this.budgetTokens,
      utilizationPct: Math.round(utilization * 1000) / 10,
      recommendedLevel,
    };
  }
}

interface Msg { role: "user" | "assistant" | "system"; content: string }

/**
 * Apply the chosen compression level to a message history.
 * Pure function — no LLM calls. The Level-2 "summary" is a heuristic
 * concatenation of unique nouns/verbs, suitable for a fast in-process
 * rewrite. Callers may choose to upgrade L2 to a real LLM summary later.
 */
export function applyCompressionLevel(
  level: CompressionLevel,
  history: Msg[],
  currentMessage: string,
): { history: Msg[]; note: string } {
  if (level === 1 || history.length === 0) {
    return { history, note: "L1: pass-through" };
  }

  if (level === 2) {
    const blob = history.map(m => `${m.role}:${m.content}`).join(" | ");
    const summary = heuristicSummary(blob, 60);
    return {
      history: [{ role: "system", content: `[HIST_SUMMARY] ${summary}` }],
      note: `L2: history of ${history.length} msgs collapsed to ${summary.length}-char summary`,
    };
  }

  // Level 3: extreme — 10-word context summary, drop all history
  const blob = history.map(m => m.content).join(" ");
  const tenWord = heuristicSummary(blob, 10);
  return {
    history: tenWord
      ? [{ role: "system", content: `[CTX10] ${tenWord}` }]
      : [],
    note: `L3: extreme — kept 10-word summary only (${tenWord.split(/\s+/).filter(Boolean).length} words)`,
  };
}

/**
 * Cheap, deterministic summary: keep the first N unique content-words.
 */
function heuristicSummary(text: string, maxWords: number): string {
  const stop = new Set([
    "the","a","an","of","to","in","on","for","is","are","was","were","be","and","or","but",
    "i","you","we","they","it","this","that","with","from","as","at","by","my","your",
    "في","من","على","إلى","أن","هذا","هذه","هو","هي","ما","لا","و","أو",
  ]);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tok of text.split(/[^\p{L}\p{N}]+/u)) {
    if (!tok) continue;
    const k = tok.toLowerCase();
    if (stop.has(k) || k.length <= 2) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(tok);
    if (out.length >= maxWords) break;
  }
  return out.join(" ");
}
