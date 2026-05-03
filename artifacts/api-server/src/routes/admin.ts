import { Router, type IRouter } from "express";
import { requireAuth, type AuthRequest } from "../lib/auth";
import { cacheStats } from "../lib/cache";
import { getAllBreakerSnapshots } from "../lib/circuit-breaker";
import { getSessionBudget } from "../lib/session-budget";
import { config } from "../lib/config";

/**
 * Read-only observability endpoints powering the System Status dashboard.
 * Each user only ever sees their own session-budget snapshot; cache + breaker
 * stats are process-wide (acceptable since this is a single-tenant deployment).
 */
const router: IRouter = Router();

router.get("/admin/cache-stats", requireAuth, async (_req: AuthRequest, res) => {
  res.json({
    enabled: config.enableSemanticCache,
    vectorEnabled: config.enableVectorCache,
    ...cacheStats(),
  });
});

router.get("/admin/breakers", requireAuth, async (_req: AuthRequest, res) => {
  const snaps = getAllBreakerSnapshots();
  const providers = Object.entries(snaps).map(([id, s]) => ({
    providerId: id,
    state: s.state,
    consecutiveFailures: s.consecutiveFailures,
    totalFailures: s.totalFailures,
    totalSuccesses: s.totalSuccesses,
    totalShortCircuits: s.totalShortCircuits,
    openedAt: s.openedAt,
    lastFailureMessage: s.lastFailureMessage,
    cooldownMsRemaining:
      s.state === "open" && s.openedAt
        ? Math.max(0, s.openedAt + config.circuitBreakerCooldownMs - Date.now())
        : 0,
  }));
  res.json({
    failureThreshold: config.circuitBreakerFailureThreshold,
    cooldownMs: config.circuitBreakerCooldownMs,
    failoverEnabled: config.enableProviderFailover,
    providers,
  });
});

router.get("/admin/session-budget", requireAuth, async (req: AuthRequest, res) => {
  const userId = String(req.user!.userId);
  const snap = getSessionBudget(userId);
  res.json({
    enabled: config.enableSessionBudget,
    thresholds: {
      warn: config.sessionBudgetWarn,
      downgrade: config.sessionBudgetDowngrade,
      hardDowngrade: config.sessionBudgetHardDowngrade,
      ceiling: config.sessionBudgetCeiling,
    },
    ttlMs: config.sessionBudgetTtlMs,
    ...snap,
  });
});

export default router;
