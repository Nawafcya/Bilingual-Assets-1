function flag(name: string, def: boolean): boolean {
  const v = process.env[name];
  if (v === undefined) return def;
  return v === "1" || v.toLowerCase() === "true";
}

export const config = {
  enableFillerStripping: flag("ENABLE_FILLER_STRIPPING", true),
  enableJsonMinify: flag("ENABLE_JSON_MINIFY", true),
  enableJsonToCsv: flag("ENABLE_JSON_TO_CSV", true),
  enableSemanticCache: flag("ENABLE_SEMANTIC_CACHE", true),
  enableVectorCache: flag("ENABLE_VECTOR_CACHE", true),
  vectorCacheSimilarity: Number(process.env.VECTOR_CACHE_SIMILARITY ?? 0.95),
  enableTfidfPruning: flag("ENABLE_TFIDF_PRUNING", true),
  enableTiktoken: flag("ENABLE_TIKTOKEN", true),
  enableLongInputTruncation: flag("ENABLE_LONG_INPUT_TRUNCATION", true),
  cacheTtlSec: Number(process.env.CACHE_TTL_SEC ?? 3600),
  cacheMaxEntries: Number(process.env.CACHE_MAX_ENTRIES ?? 500),
  pruningKeepMostRecent: Number(process.env.PRUNING_KEEP_RECENT ?? 2),
  pruningMaxOlderKept: Number(process.env.PRUNING_MAX_OLDER ?? 4),
  pruningMinSimilarity: Number(process.env.PRUNING_MIN_SIM ?? 0.05),
  circuitBreakerFailureThreshold: Number(process.env.CB_FAILURE_THRESHOLD ?? 3),
  circuitBreakerCooldownMs: Number(process.env.CB_COOLDOWN_MS ?? 30_000),
  enableProviderFailover: flag("ENABLE_PROVIDER_FAILOVER", true),
  enableSessionBudget: flag("ENABLE_SESSION_BUDGET", true),
  sessionBudgetUsd: Number(process.env.SESSION_BUDGET_USD ?? 1.0),
  sessionBudgetWarn: Number(process.env.SESSION_BUDGET_WARN ?? 0.6),
  sessionBudgetDowngrade: Number(process.env.SESSION_BUDGET_DOWNGRADE ?? 0.75),
  sessionBudgetHardDowngrade: Number(process.env.SESSION_BUDGET_HARD ?? 0.85),
  sessionBudgetCeiling: Number(process.env.SESSION_BUDGET_CEILING ?? 1.0),
  sessionBudgetTtlMs: Number(process.env.SESSION_BUDGET_TTL_MS ?? 60 * 60 * 1000),
};
