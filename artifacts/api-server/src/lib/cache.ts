import crypto from "node:crypto";
import { config } from "./config";

interface CacheEntry {
  key: string;
  response: string;
  routedTo: string;
  expiresAt: number;
}

// JS Map iteration order = insertion order. We re-insert on every read so the
// oldest key in iteration order is genuinely the least-recently-used.
const store = new Map<string, CacheEntry>();

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function hashKey(modelHint: string, language: string, normalized: string): string {
  return crypto.createHash("sha256").update(`${modelHint}|${language}|${normalized}`).digest("hex");
}

function evictIfFull() {
  while (store.size > config.cacheMaxEntries) {
    const oldest = store.keys().next();
    if (oldest.done) break;
    store.delete(oldest.value);
  }
}

export function cacheGet(modelHint: string, language: string, query: string): CacheEntry | null {
  if (!config.enableSemanticCache) return null;
  const key = hashKey(modelHint, language, normalize(query));
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    store.delete(key);
    return null;
  }
  // True LRU: re-insert moves to the end of iteration order
  store.delete(key);
  store.set(key, hit);
  return hit;
}

export function cacheSet(modelHint: string, language: string, query: string, response: string, routedTo: string): void {
  if (!config.enableSemanticCache) return;
  const key = hashKey(modelHint, language, normalize(query));
  if (store.has(key)) store.delete(key);
  store.set(key, {
    key,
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
  return { size: store.size, max: config.cacheMaxEntries };
}
