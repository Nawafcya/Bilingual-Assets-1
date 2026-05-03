import { config } from "./config";

const STOPWORDS = new Set([
  "the","a","an","of","to","in","on","for","is","are","was","were","be","been","and","or","but","if","then","that","this","it","as","at","by","with","from",
  "في","من","على","إلى","أن","هذا","هذه","ذلك","تلك","هو","هي","ما","لا","لم","لن","قد","كان","كانت","يكون",
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(t => t.length > 1 && !STOPWORDS.has(t));
}

function termFreq(tokens: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tokens) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

function cosineTfIdf(qTf: Map<string, number>, dTf: Map<string, number>, idf: Map<string, number>): number {
  let dot = 0, qn = 0, dn = 0;
  for (const [t, f] of qTf) {
    const w = f * (idf.get(t) ?? 0);
    qn += w * w;
    const dw = (dTf.get(t) ?? 0) * (idf.get(t) ?? 0);
    if (dw) dot += w * dw;
  }
  for (const [t, f] of dTf) {
    const w = f * (idf.get(t) ?? 0);
    dn += w * w;
  }
  if (qn === 0 || dn === 0) return 0;
  return dot / (Math.sqrt(qn) * Math.sqrt(dn));
}

export interface ScoredMessage<T> {
  message: T;
  similarity: number;
  index: number;
}

export function rankBySimilarity<T extends { content: string }>(
  query: string,
  messages: T[],
): ScoredMessage<T>[] {
  if (messages.length === 0) return [];
  const docs = messages.map(m => tokenize(m.content));
  const qTokens = tokenize(query);
  const df = new Map<string, number>();
  for (const d of [qTokens, ...docs]) {
    for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const N = docs.length + 1;
  const idf = new Map<string, number>();
  for (const [t, f] of df) idf.set(t, Math.log(1 + N / f));

  const qTf = termFreq(qTokens);
  return messages.map((m, i) => ({
    message: m,
    similarity: cosineTfIdf(qTf, termFreq(docs[i]), idf),
    index: i,
  }));
}

/**
 * Prune older messages by TF-IDF similarity to the current query.
 * Always keeps the most-recent N (config.pruningKeepMostRecent), and at most
 * config.pruningMaxOlderKept additional older messages selected by similarity.
 * Preserves chronological order in the returned array.
 */
export function pruneByRelevance<T extends { content: string }>(
  messages: T[],
  query: string,
): { kept: T[]; pruned: number } {
  if (!config.enableTfidfPruning) return { kept: messages, pruned: 0 };
  const keepRecent = Math.max(0, config.pruningKeepMostRecent);
  if (messages.length <= keepRecent) return { kept: messages, pruned: 0 };

  const recent = messages.slice(-keepRecent);
  const older = messages.slice(0, -keepRecent);

  const ranked = rankBySimilarity(query, older)
    .filter(s => s.similarity >= config.pruningMinSimilarity)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, config.pruningMaxOlderKept);

  const keptOlderIdx = new Set(ranked.map(r => r.index));
  const keptOlder = older.filter((_, i) => keptOlderIdx.has(i));
  return { kept: [...keptOlder, ...recent], pruned: older.length - keptOlder.length };
}
