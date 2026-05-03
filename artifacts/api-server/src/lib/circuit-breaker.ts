import { logger } from "./logger";
import { config } from "./config";

/**
 * Per-provider circuit breaker with classic CLOSED → OPEN → HALF_OPEN states.
 *
 *   CLOSED     all calls pass; consecutive failures counted
 *              ↓ (consecutive failures ≥ failureThreshold)
 *   OPEN       all calls rejected immediately (fail-fast)
 *              ↓ (cooldownMs elapsed)
 *   HALF_OPEN  one probe call allowed; success → CLOSED, failure → OPEN
 *
 * State is held per provider id (e.g. "openai", "anthropic", "ollama", "vllm")
 * in a process-wide registry. Manual reset is exposed for tests.
 */

export type CircuitState = "closed" | "open" | "half_open";

export class CircuitOpenError extends Error {
  constructor(public readonly providerId: string, public readonly openedAt: number) {
    super(`Circuit breaker OPEN for provider "${providerId}"`);
    this.name = "CircuitOpenError";
  }
}

interface BreakerStats {
  state: CircuitState;
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
  totalShortCircuits: number;
  openedAt: number | null;
  lastFailureMessage: string | null;
}

class CircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private totalFailures = 0;
  private totalSuccesses = 0;
  private totalShortCircuits = 0;
  private openedAt: number | null = null;
  private halfOpenInFlight = false;
  private lastFailureMessage: string | null = null;

  constructor(public readonly providerId: string) {}

  /** Returns true if a call should be attempted; transitions state if needed. */
  canAttempt(): boolean {
    if (this.state === "closed") return true;
    if (this.state === "open") {
      const elapsed = Date.now() - (this.openedAt ?? 0);
      if (elapsed >= config.circuitBreakerCooldownMs) {
        this.state = "half_open";
        this.halfOpenInFlight = false;
        logger.info({ provider: this.providerId, elapsedMs: elapsed }, "circuit-breaker: OPEN → HALF_OPEN");
        return this.tryAcquireHalfOpenSlot();
      }
      return false;
    }
    // half_open
    return this.tryAcquireHalfOpenSlot();
  }

  private tryAcquireHalfOpenSlot(): boolean {
    if (this.halfOpenInFlight) return false;
    this.halfOpenInFlight = true;
    return true;
  }

  recordSuccess() {
    this.totalSuccesses++;
    this.consecutiveFailures = 0;
    if (this.state !== "closed") {
      logger.info({ provider: this.providerId, prev: this.state }, "circuit-breaker: → CLOSED (recovered)");
      this.state = "closed";
      this.openedAt = null;
    }
    this.halfOpenInFlight = false;
  }

  recordFailure(err: unknown) {
    this.totalFailures++;
    this.consecutiveFailures++;
    this.lastFailureMessage = err instanceof Error ? err.message : String(err);
    this.halfOpenInFlight = false;

    if (this.state === "half_open") {
      // Probe failed → re-open with fresh cooldown
      this.state = "open";
      this.openedAt = Date.now();
      logger.warn({ provider: this.providerId, err: this.lastFailureMessage }, "circuit-breaker: HALF_OPEN probe failed → OPEN");
      return;
    }

    if (this.consecutiveFailures >= config.circuitBreakerFailureThreshold) {
      this.state = "open";
      this.openedAt = Date.now();
      logger.warn(
        { provider: this.providerId, consecutiveFailures: this.consecutiveFailures, err: this.lastFailureMessage },
        "circuit-breaker: → OPEN (threshold breached)",
      );
    }
  }

  recordShortCircuit() {
    this.totalShortCircuits++;
  }

  reset() {
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenInFlight = false;
    this.lastFailureMessage = null;
  }

  snapshot(): BreakerStats {
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      totalFailures: this.totalFailures,
      totalSuccesses: this.totalSuccesses,
      totalShortCircuits: this.totalShortCircuits,
      openedAt: this.openedAt,
      lastFailureMessage: this.lastFailureMessage,
    };
  }
}

const registry = new Map<string, CircuitBreaker>();

function get(providerId: string): CircuitBreaker {
  let cb = registry.get(providerId);
  if (!cb) {
    cb = new CircuitBreaker(providerId);
    registry.set(providerId, cb);
  }
  return cb;
}

/**
 * Wraps an async provider call with the circuit breaker for that provider.
 * Throws `CircuitOpenError` immediately if the breaker is OPEN.
 */
export async function withCircuitBreaker<T>(providerId: string, fn: () => Promise<T>): Promise<T> {
  const cb = get(providerId);
  if (!cb.canAttempt()) {
    cb.recordShortCircuit();
    throw new CircuitOpenError(providerId, cb.snapshot().openedAt ?? Date.now());
  }
  try {
    const result = await fn();
    cb.recordSuccess();
    return result;
  } catch (err) {
    cb.recordFailure(err);
    throw err;
  }
}

export function isProviderHealthy(providerId: string): boolean {
  const cb = registry.get(providerId);
  if (!cb) return true; // never called → assume healthy
  return cb.snapshot().state !== "open";
}

export function getBreakerSnapshot(providerId: string): BreakerStats | null {
  return registry.get(providerId)?.snapshot() ?? null;
}

export function getAllBreakerSnapshots(): Record<string, BreakerStats> {
  const out: Record<string, BreakerStats> = {};
  for (const [k, v] of registry) out[k] = v.snapshot();
  return out;
}

/** Test-only helpers. */
export function resetBreaker(providerId: string) {
  registry.get(providerId)?.reset();
}
export function resetAllBreakers() {
  for (const cb of registry.values()) cb.reset();
}
