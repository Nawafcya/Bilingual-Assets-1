import { logger } from "./logger";
import { config } from "./config";
import { MODELS, type ModelInfo, getAvailableModels } from "./router";
import { isProviderHealthy } from "./circuit-breaker";

/**
 * Per-user session budget tracker with automatic model downgrade.
 *
 *   utilization              behavior
 *   ─────────────────────    ────────────────────────────────────────────────
 *   <  warn (60%)            no change
 *   ≥  warn (60%)            warning surfaced; no model change yet
 *   ≥  downgrade (75%)       routed model dropped one tier (cheaper available)
 *   ≥  hardDowngrade (85%)   forced to cheapest available model (open-source if any)
 *   ≥  ceiling (100%)        request rejected with BudgetExceededError
 *
 * Spend is tracked in dollars (input + output tokens × per-model cost).
 * Buckets are keyed per userId, expire after `sessionTtlMs` of idleness, and
 * are reset on `resetUser(userId)`.
 */

export class BudgetExceededError extends Error {
  constructor(public readonly userId: string, public readonly snapshot: SessionBudgetSnapshot) {
    super(`Session budget exceeded for user "${userId}" (${snapshot.utilizationPct.toFixed(1)}% of $${snapshot.budgetUsd})`);
    this.name = "BudgetExceededError";
  }
}

export interface SessionBudgetSnapshot {
  userId: string;
  budgetUsd: number;
  spentUsd: number;
  utilizationPct: number;
  startedAt: number;
  lastActivityAt: number;
  requestCount: number;
}

export interface DowngradeDecision {
  /** The model that should actually be used (may be the same as input). */
  model: ModelInfo;
  /** True if `model` differs from the requested one. */
  downgraded: boolean;
  /** Reason tag for the optimizations array, e.g. "auto-downgrade(gpt-4o→gpt-4o-mini, 78% spent)". */
  tag: string | null;
  /** Human-readable note suitable for the routingReason suffix. */
  note: string | null;
  snapshot: SessionBudgetSnapshot;
}

interface Bucket {
  budgetUsd: number;
  spentUsd: number;
  startedAt: number;
  lastActivityAt: number;
  requestCount: number;
}

const buckets = new Map<string, Bucket>();

function defaultBudget(): number {
  return config.sessionBudgetUsd;
}

function newBucket(): Bucket {
  const now = Date.now();
  return { budgetUsd: defaultBudget(), spentUsd: 0, startedAt: now, lastActivityAt: now, requestCount: 0 };
}

function getOrCreate(userId: string): Bucket {
  let b = buckets.get(userId);
  const now = Date.now();
  if (b && now - b.lastActivityAt > config.sessionBudgetTtlMs) {
    // TTL expired — start a fresh session
    logger.info({ userId, idleMs: now - b.lastActivityAt }, "session-budget: idle TTL expired — bucket reset");
    b = undefined;
  }
  if (!b) {
    b = newBucket();
    buckets.set(userId, b);
  }
  return b;
}

function snapshotOf(userId: string, b: Bucket): SessionBudgetSnapshot {
  const utilization = b.budgetUsd > 0 ? b.spentUsd / b.budgetUsd : 0;
  return {
    userId,
    budgetUsd: b.budgetUsd,
    spentUsd: Math.round(b.spentUsd * 1_000_000) / 1_000_000,
    utilizationPct: Math.round(utilization * 1000) / 10,
    startedAt: b.startedAt,
    lastActivityAt: b.lastActivityAt,
    requestCount: b.requestCount,
  };
}

export function getSessionBudget(userId: string): SessionBudgetSnapshot {
  return snapshotOf(userId, getOrCreate(userId));
}

/**
 * Records actual dollar spend for a user. Call after the LLM responds.
 */
export function recordSpend(userId: string, dollars: number): SessionBudgetSnapshot {
  const b = getOrCreate(userId);
  b.spentUsd += Math.max(0, dollars);
  b.requestCount += 1;
  b.lastActivityAt = Date.now();
  return snapshotOf(userId, b);
}

export function resetUser(userId: string): void {
  buckets.delete(userId);
}

export function resetAllSessions(): void {
  buckets.clear();
}

/**
 * Sets a custom budget for a user (e.g. tier upgrades). Preserves existing spend.
 */
export function setUserBudget(userId: string, budgetUsd: number): SessionBudgetSnapshot {
  const b = getOrCreate(userId);
  b.budgetUsd = Math.max(0.0001, budgetUsd);
  return snapshotOf(userId, b);
}

/**
 * Pre-flight check before dispatching to a model. May:
 *   • throw BudgetExceededError if at 100%+
 *   • downgrade the requested model to the next-cheaper healthy one
 *   • force the cheapest available model at hardDowngrade%
 *
 * Returns the model that should actually be used.
 */
export function applyBudgetDowngrade(userId: string | undefined, requested: ModelInfo): DowngradeDecision {
  if (!userId || !config.enableSessionBudget) {
    return { model: requested, downgraded: false, tag: null, note: null, snapshot: getSessionBudget(userId ?? "_anon") };
  }

  const snap = getSessionBudget(userId);
  const utilization = snap.budgetUsd > 0 ? snap.spentUsd / snap.budgetUsd : 0;

  // Hard ceiling — reject the request entirely
  if (utilization >= config.sessionBudgetCeiling) {
    throw new BudgetExceededError(userId, snap);
  }

  // Build the cheaper-than-requested chain among available + healthy models.
  const available = getAvailableModels()
    .filter(m => isProviderHealthy(m.provider))
    .sort((a, b) => a.costPer1kTokens - b.costPer1kTokens);

  if (available.length === 0) {
    return { model: requested, downgraded: false, tag: null, note: null, snapshot: snap };
  }

  // Hard downgrade: force the cheapest healthy available model
  if (utilization >= config.sessionBudgetHardDowngrade) {
    const cheapest = available[0]!;
    if (cheapest.id === requested.id) {
      return { model: requested, downgraded: false, tag: `budget-warn(${snap.utilizationPct}%)`, note: null, snapshot: snap };
    }
    return {
      model: cheapest,
      downgraded: true,
      tag: `auto-downgrade-hard(${requested.id}→${cheapest.id}, ${snap.utilizationPct}% spent)`,
      note: `Session budget at ${snap.utilizationPct}% — forced to cheapest available (${cheapest.displayName})`,
      snapshot: snap,
    };
  }

  // Soft downgrade: pick the next-cheaper model in the same family if any.
  if (utilization >= config.sessionBudgetDowngrade) {
    const cheaper = available.find(m => m.costPer1kTokens < requested.costPer1kTokens);
    if (!cheaper || cheaper.id === requested.id) {
      return { model: requested, downgraded: false, tag: `budget-warn(${snap.utilizationPct}%)`, note: null, snapshot: snap };
    }
    return {
      model: cheaper,
      downgraded: true,
      tag: `auto-downgrade(${requested.id}→${cheaper.id}, ${snap.utilizationPct}% spent)`,
      note: `Session budget at ${snap.utilizationPct}% — downgraded to ${cheaper.displayName} to extend session`,
      snapshot: snap,
    };
  }

  // Soft warn
  if (utilization >= config.sessionBudgetWarn) {
    return { model: requested, downgraded: false, tag: `budget-warn(${snap.utilizationPct}%)`, note: null, snapshot: snap };
  }

  return { model: requested, downgraded: false, tag: null, note: null, snapshot: snap };
}

/** Compute dollar cost for a token count against a specific model. */
export function dollarsForModel(modelId: string, totalTokens: number): number {
  const m = MODELS.find(x => x.id === modelId);
  const perK = m?.costPer1kTokens ?? 0;
  return (totalTokens / 1000) * perK;
}
