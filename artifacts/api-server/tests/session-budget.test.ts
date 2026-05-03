import { describe, it, expect, beforeEach } from "vitest";
import {
  getSessionBudget,
  recordSpend,
  resetAllSessions,
  setUserBudget,
  applyBudgetDowngrade,
  BudgetExceededError,
  dollarsForModel,
} from "../src/lib/session-budget";
import { MODELS } from "../src/lib/router";
import { resetAllBreakers } from "../src/lib/circuit-breaker";
import { config } from "../src/lib/config";

const USER = "user-test-1";

const findModel = (id: string) => MODELS.find(m => m.id === id)!;

describe("session budget — bookkeeping", () => {
  beforeEach(() => {
    resetAllSessions();
    resetAllBreakers();
    process.env.ANTHROPIC_API_KEY = "test";
    process.env.OPENAI_API_KEY = "test";
  });

  it("starts at $0 spent / 0% utilization", () => {
    const snap = getSessionBudget(USER);
    expect(snap.spentUsd).toBe(0);
    expect(snap.utilizationPct).toBe(0);
    expect(snap.budgetUsd).toBe(config.sessionBudgetUsd);
    expect(snap.requestCount).toBe(0);
  });

  it("accumulates spend across requests", () => {
    recordSpend(USER, 0.10);
    recordSpend(USER, 0.05);
    const snap = getSessionBudget(USER);
    expect(snap.spentUsd).toBeCloseTo(0.15, 5);
    expect(snap.requestCount).toBe(2);
  });

  it("isolates spend per user", () => {
    recordSpend("alice", 0.20);
    recordSpend("bob", 0.05);
    expect(getSessionBudget("alice").spentUsd).toBeCloseTo(0.20, 5);
    expect(getSessionBudget("bob").spentUsd).toBeCloseTo(0.05, 5);
  });

  it("setUserBudget changes ceiling without losing spend", () => {
    recordSpend(USER, 0.30);
    const snap = setUserBudget(USER, 5.0);
    expect(snap.budgetUsd).toBe(5.0);
    expect(snap.spentUsd).toBeCloseTo(0.30, 5);
    expect(snap.utilizationPct).toBeCloseTo(6.0, 1);
  });

  it("dollarsForModel computes by model price", () => {
    expect(dollarsForModel("gpt-4o", 1000)).toBeCloseTo(0.0025, 6);
    expect(dollarsForModel("gpt-4o-mini", 1000)).toBeCloseTo(0.00015, 6);
    expect(dollarsForModel("ollama", 1000)).toBe(0);
  });
});

describe("session budget — auto-downgrade", () => {
  beforeEach(() => {
    resetAllSessions();
    resetAllBreakers();
    process.env.ANTHROPIC_API_KEY = "test";
    process.env.OPENAI_API_KEY = "test";
    delete process.env.OLLAMA_BASE_URL;
    delete process.env.VLLM_BASE_URL;
  });

  it("no userId → never downgrades", () => {
    const dec = applyBudgetDowngrade(undefined, findModel("gpt-4o"));
    expect(dec.downgraded).toBe(false);
    expect(dec.model.id).toBe("gpt-4o");
    expect(dec.tag).toBeNull();
  });

  it("under warn threshold → no change, no warning tag", () => {
    setUserBudget(USER, 1.0);
    recordSpend(USER, 0.20); // 20%
    const dec = applyBudgetDowngrade(USER, findModel("gpt-4o"));
    expect(dec.downgraded).toBe(false);
    expect(dec.tag).toBeNull();
  });

  it("at warn threshold (60%) → warning tag, model unchanged", () => {
    setUserBudget(USER, 1.0);
    recordSpend(USER, 0.65); // 65%
    const dec = applyBudgetDowngrade(USER, findModel("gpt-4o"));
    expect(dec.downgraded).toBe(false);
    expect(dec.model.id).toBe("gpt-4o");
    expect(dec.tag).toMatch(/^budget-warn\(/);
  });

  it("at downgrade threshold (75%) → drops gpt-4o to a cheaper model", () => {
    setUserBudget(USER, 1.0);
    recordSpend(USER, 0.78); // 78%
    const dec = applyBudgetDowngrade(USER, findModel("gpt-4o"));
    expect(dec.downgraded).toBe(true);
    expect(dec.model.costPer1kTokens).toBeLessThan(findModel("gpt-4o").costPer1kTokens);
    expect(dec.tag).toMatch(/^auto-downgrade\(gpt-4o→/);
    expect(dec.note).toContain("78");
  });

  it("at hard-downgrade threshold (85%) → forces cheapest available", () => {
    setUserBudget(USER, 1.0);
    recordSpend(USER, 0.90); // 90%
    const dec = applyBudgetDowngrade(USER, findModel("gpt-4o"));
    expect(dec.downgraded).toBe(true);
    expect(dec.tag).toMatch(/^auto-downgrade-hard\(/);
    // Cheapest among openai+anthropic = gpt-4o-mini ($0.00015)
    expect(dec.model.id).toBe("gpt-4o-mini");
  });

  it("at ceiling (100%) → throws BudgetExceededError", () => {
    setUserBudget(USER, 1.0);
    recordSpend(USER, 1.05);
    expect(() => applyBudgetDowngrade(USER, findModel("gpt-4o"))).toThrow(BudgetExceededError);
  });

  it("does not 'upgrade' a model that's already cheap", () => {
    setUserBudget(USER, 1.0);
    recordSpend(USER, 0.78); // 78% — soft downgrade range
    const dec = applyBudgetDowngrade(USER, findModel("gpt-4o-mini"));
    // gpt-4o-mini is already the cheapest available; nothing cheaper to drop to
    expect(dec.downgraded).toBe(false);
    expect(dec.model.id).toBe("gpt-4o-mini");
    expect(dec.tag).toMatch(/^budget-warn\(/);
  });

  it("respects healthy-provider filter — won't downgrade to a tripped breaker", async () => {
    // Trip the openai breaker by repeated failures
    const { withCircuitBreaker } = await import("../src/lib/circuit-breaker");
    for (let i = 0; i < config.circuitBreakerFailureThreshold; i++) {
      try { await withCircuitBreaker("openai", async () => { throw new Error("down"); }); }
      catch {}
    }
    setUserBudget(USER, 1.0);
    recordSpend(USER, 0.90); // hard downgrade
    const dec = applyBudgetDowngrade(USER, findModel("claude-sonnet"));
    // openai is unhealthy → cheapest healthy is anthropic's claude-haiku ($0.00025)
    expect(dec.model.id).toBe("claude-haiku");
  });
});
