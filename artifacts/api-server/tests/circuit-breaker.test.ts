import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  withCircuitBreaker,
  CircuitOpenError,
  getBreakerSnapshot,
  isProviderHealthy,
  resetAllBreakers,
} from "../src/lib/circuit-breaker";
import { config } from "../src/lib/config";

const PROV = "test-provider";

describe("circuit breaker — state machine", () => {
  beforeEach(() => {
    resetAllBreakers();
    vi.useRealTimers();
  });

  it("starts CLOSED and passes calls through", async () => {
    const result = await withCircuitBreaker(PROV, async () => "ok");
    expect(result).toBe("ok");
    const snap = getBreakerSnapshot(PROV)!;
    expect(snap.state).toBe("closed");
    expect(snap.totalSuccesses).toBe(1);
    expect(snap.consecutiveFailures).toBe(0);
  });

  it("counts consecutive failures without opening below threshold", async () => {
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold - 1; i++) {
      await expect(fail()).rejects.toThrow("boom");
    }
    expect(getBreakerSnapshot(PROV)!.state).toBe("closed");
  });

  it("transitions CLOSED → OPEN after N consecutive failures", async () => {
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      await expect(fail()).rejects.toThrow();
    }
    const snap = getBreakerSnapshot(PROV)!;
    expect(snap.state).toBe("open");
    expect(snap.openedAt).not.toBeNull();
    expect(isProviderHealthy(PROV)).toBe(false);
  });

  it("OPEN circuit short-circuits new calls without invoking fn", async () => {
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      await expect(fail()).rejects.toThrow();
    }
    const fn = vi.fn(async () => "should not run");
    await expect(withCircuitBreaker(PROV, fn)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(fn).not.toHaveBeenCalled();
    expect(getBreakerSnapshot(PROV)!.totalShortCircuits).toBeGreaterThanOrEqual(1);
  });

  it("a single success resets the consecutive-failure counter", async () => {
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    await expect(fail()).rejects.toThrow();
    await expect(fail()).rejects.toThrow();
    expect(getBreakerSnapshot(PROV)!.consecutiveFailures).toBe(2);

    await withCircuitBreaker(PROV, async () => "ok");
    expect(getBreakerSnapshot(PROV)!.consecutiveFailures).toBe(0);
    expect(getBreakerSnapshot(PROV)!.state).toBe("closed");
  });

  it("OPEN → HALF_OPEN after cooldown, success → CLOSED", async () => {
    vi.useFakeTimers();
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      await expect(fail()).rejects.toThrow();
    }
    expect(getBreakerSnapshot(PROV)!.state).toBe("open");

    // Advance past cooldown
    vi.advanceTimersByTime(config.circuitBreakerCooldownMs + 1);

    // Probe — should be allowed and transition to closed on success
    const probe = vi.fn(async () => "recovered");
    const result = await withCircuitBreaker(PROV, probe);
    expect(result).toBe("recovered");
    expect(probe).toHaveBeenCalledTimes(1);
    expect(getBreakerSnapshot(PROV)!.state).toBe("closed");
  });

  it("HALF_OPEN probe failure re-opens the circuit", async () => {
    vi.useFakeTimers();
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      await expect(fail()).rejects.toThrow();
    }
    vi.advanceTimersByTime(config.circuitBreakerCooldownMs + 1);
    await expect(fail()).rejects.toThrow("boom");
    expect(getBreakerSnapshot(PROV)!.state).toBe("open");
  });

  it("HALF_OPEN allows only ONE probe in flight at a time", async () => {
    vi.useFakeTimers();
    const fail = () => withCircuitBreaker(PROV, async () => { throw new Error("boom"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      await expect(fail()).rejects.toThrow();
    }
    vi.advanceTimersByTime(config.circuitBreakerCooldownMs + 1);

    let resolveProbe!: (v: string) => void;
    const slowProbe = new Promise<string>(r => { resolveProbe = r; });
    const probe1 = withCircuitBreaker(PROV, () => slowProbe);

    // Second concurrent call must be rejected (only one probe slot)
    const probe2 = vi.fn(async () => "should not run");
    await expect(withCircuitBreaker(PROV, probe2)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(probe2).not.toHaveBeenCalled();

    resolveProbe("ok");
    await expect(probe1).resolves.toBe("ok");
    expect(getBreakerSnapshot(PROV)!.state).toBe("closed");
  });

  it("isolates breakers per provider id", async () => {
    const failA = () => withCircuitBreaker("provA", async () => { throw new Error("a"); });
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      await expect(failA()).rejects.toThrow();
    }
    expect(isProviderHealthy("provA")).toBe(false);
    expect(isProviderHealthy("provB")).toBe(true);

    const result = await withCircuitBreaker("provB", async () => "B-ok");
    expect(result).toBe("B-ok");
  });
});
