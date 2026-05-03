import crypto from "node:crypto";
import { config } from "./config";

interface CacheEntry {
  key: string;
  response: string;
  routedTo: string;
  expiresAt: number;
}

const store = new Map<string, CacheEntry>();

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

function hashKey(modelHint: string, language: string, normalized: string): string {
  return crypto.createHash("sha256").update(`${modelHint}|${language}|${normalized}`).digest("hex");
}

function evictExpired() {
  const now = Date.now();
  for (const [k, v] of store) if (v.expiresAt < now) store.delete(k);
  while (store.size > config.cacheMaxEntries) {
    const first = store.keys().next().value;
    if (!first) break;
    store.delete(first);
  }
}

export function cacheGet(modelHint: string, language: string, query: string): CacheEntry | null {
  if (!config.enableSemanticCache) return null;
  evictExpired();
  const key = hashKey(modelHint, language, normalize(query));
  const hit = store.get(key);
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) {
    store.delete(key);
    return null;
  }
  return hit;
}

export function cacheSet(modelHint: string, language: string, query: string, response: string, routedTo: string): void {
  if (!config.enableSemanticCache) return;
  const key = hashKey(modelHint, language, normalize(query));
  store.set(key, {
    key,
    response,
    routedTo,
    expiresAt: Date.now() + config.cacheTtlSec * 1000,
  });
  evictExpired();
}

export function cacheStats() {
  return { size: store.size, max: config.cacheMaxEntries };
}
