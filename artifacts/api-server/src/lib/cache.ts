import crypto from "node:crypto";
import { config } from "./config";

interface CacheEntry {
  key: string;
  /** Raw normalized query text — kept so cosine scans can re-score on demand. */
  normalizedQuery: string;
  /** L2-normalized hash-trick embedding (length = EMBED_DIM). */
  vector: Float32Array;
  response: string;
  routedTo: string;
  expiresAt: number;
}

// JS Map iteration order = insertion order. We re-insert on every read so the
// oldest key in iteration order is genuinely the least-recently-used.
const store = new Map<string, CacheEntry>();

const counters = {
  exactHits: 0,
  vectorHits: 0,
  misses: 0,
  sets: 0,
  evictions: 0,
};

export function resetCacheStats(): void {
  counters.exactHits = 0;
  counters.vectorHits = 0;
  counters.misses = 0;
  counters.sets = 0;
  counters.evictions = 0;
}

// ─────────────────────────────────────────────────────────────────────────────
// Hash-trick sentence embedding (pure JS, no model download required).
//
// We hash two feature classes into a fixed-size vector:
//   • whole word tokens     — captures lexical equivalence
//   • character trigrams    — captures spelling variants & shared substrings
//
// The result is L2-normalized, so cosine similarity between two embeddings is
// just their dot product. This works for both English and Arabic because we
// operate on Unicode code points, not byte ranges.
// ─────────────────────────────────────────────────────────────────────────────

const EMBED_DIM = 512;

function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function embed(text: string, dim = EMBED_DIM): Float32Array {
  const v = new Float32Array(dim);
  const norm = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (norm.length === 0) return v;

  // Word features (weight 1.0)
  const words = norm.split(/\s+/);
  for (const w of words) {
    if (w.length === 0) continue;
    v[fnv1a32(w) % dim]! += 1.0;
  }

  // Character trigram features (weight 0.5) — provides robustness to typos,
  // morphology variants, and partial overlap between near-paraphrases.
  const padded = ` ${norm} `;
  for (let i = 0; i < padded.length - 2; i++) {
    v[fnv1a32(padded.slice(i, i + 3)) % dim]! += 0.5;
  }

  // L2-normalize
  let mag = 0;
  for (let i = 0; i < dim; i++) mag += v[i]! * v[i]!;
  mag = Math.sqrt(mag);
  if (mag === 0) return v;
  for (let i = 0; i < dim; i++) v[i]! /= mag;
  return v;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  // Both vectors are already L2-normalized → cosine == dot product.
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cache primitives
// ─────────────────────────────────────────────────────────────────────────────

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function scopePrefix(modelHint: string, language: string): string {
  return `${modelHint}|${language}|`;
}

/**
 * Build the canonical cache key. The `scope|` prefix is kept verbatim so the
 * similarity scan can filter entries by string prefix without parsing the
 * SHA tail.
 */
function buildKey(modelHint: string, language: string, normalized: string): string {
  const sha = crypto.createHash("sha256").update(`${modelHint}|${language}|${normalized}`).digest("hex");
  return `${scopePrefix(modelHint, language)}${sha}`;
}

function evictIfFull() {
  while (store.size > config.cacheMaxEntries) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    store.delete(oldest.value);
    counters.evictions++;
  }
}

function touch(key: string, hit: CacheEntry) {
  // True LRU: re-insert moves to the end of iteration order.
  store.delete(key);
  store.set(key, hit);
}

export interface CacheHit extends CacheEntry {
  /** 1.0 for exact match; cosine score (>= threshold) for vector match. */
  similarity: number;
  matchedQuery: string;
}

/**
 * Backwards-compatible exact-match lookup. Existing call sites use this.
 */
export function cacheGet(modelHint: string, language: string, query: string): CacheEntry | null {
  if (!config.enableSemanticCache) return null;
  const normalized = normalize(query);
  const key = buildKey(modelHint, language, normalized);
  const hit = store.get(key);
  if (!hit) { counters.misses++; return null; }
  if (hit.expiresAt < Date.now()) {
    store.delete(key);
    counters.misses++;
    return null;
  }
  touch(key, hit);
  counters.exactHits++;
  return hit;
}

/**
 * Vector-similarity lookup: tries exact match first (O(1)), then falls back to
 * cosine similarity scan over entries scoped to the same (model, language).
 *
 * Returns the best match whose cosine ≥ `threshold`. Default threshold pulled
 * from config (0.95 by default per spec).
 */
export function cacheGetSimilar(
  modelHint: string,
  language: string,
  query: string,
  threshold: number = config.vectorCacheSimilarity,
): CacheHit | null {
  if (!config.enableSemanticCache) return null;

  // 1. Exact match — fast path
  const normalized = normalize(query);
  const exact = buildKey(modelHint, language, normalized);
  const exactHit = store.get(exact);
  if (exactHit && exactHit.expiresAt >= Date.now()) {
    touch(exact, exactHit);
    counters.exactHits++;
    return { ...exactHit, similarity: 1.0, matchedQuery: exactHit.normalizedQuery };
  }
  if (exactHit) store.delete(exact);

  if (!config.enableVectorCache) { counters.misses++; return null; }

  // 2. Cosine similarity scan over same-scope entries
  const queryVec = embed(normalized);
  const prefix = scopePrefix(modelHint, language);
  let best: { entry: CacheEntry; score: number; key: string } | null = null;
  const now = Date.now();
  for (const [k, entry] of store) {
    if (!k.startsWith(prefix)) continue;
    if (entry.expiresAt < now) continue;
    const s = cosineSimilarity(queryVec, entry.vector);
    if (s >= threshold && (!best || s > best.score)) {
      best = { entry, score: s, key: k };
    }
  }
  if (!best) { counters.misses++; return null; }
  touch(best.key, best.entry);
  counters.vectorHits++;
  return { ...best.entry, similarity: best.score, matchedQuery: best.entry.normalizedQuery };
}

export function cacheSet(modelHint: string, language: string, query: string, response: string, routedTo: string): void {
  if (!config.enableSemanticCache) return;
  counters.sets++;
  const normalized = normalize(query);
  const key = buildKey(modelHint, language, normalized);
  if (store.has(key)) store.delete(key);
  store.set(key, {
    key,
    normalizedQuery: normalized,
    vector: embed(normalized),
    response,
    routedTo,
    expiresAt: Date.now() + config.cacheTtlSec * 1000,
  });
  evictIfFull();
}

export function cacheClear(): void {
  store.clear();
}

export function cacheStats() {
  const totalLookups = counters.exactHits + counters.vectorHits + counters.misses;
  const hits = counters.exactHits + counters.vectorHits;
  return {
    size: store.size,
    max: config.cacheMaxEntries,
    exactHits: counters.exactHits,
    vectorHits: counters.vectorHits,
    misses: counters.misses,
    sets: counters.sets,
    evictions: counters.evictions,
    hitRate: totalLookups > 0 ? Math.round((hits / totalLookups) * 1000) / 10 : 0,
    similarityThreshold: config.vectorCacheSimilarity,
    embedDim: EMBED_DIM,
  };
}
