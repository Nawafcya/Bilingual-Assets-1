import { describe, it, expect, beforeEach } from "vitest";
import { cacheGet, cacheSet, cacheClear, cacheStats } from "../src/lib/cache";

describe("semantic cache", () => {
  beforeEach(() => cacheClear());

  it("returns null on miss", () => {
    expect(cacheGet("auto", "en", "what is 2+2")).toBeNull();
  });

  it("returns hit on identical query", () => {
    cacheSet("auto", "en", "what is 2+2", "4", "claude-haiku");
    const hit = cacheGet("auto", "en", "what is 2+2");
    expect(hit?.response).toBe("4");
    expect(hit?.routedTo).toBe("claude-haiku");
  });

  it("normalizes case and whitespace", () => {
    cacheSet("auto", "en", "What  IS  2+2 ?", "4", "claude-haiku");
    expect(cacheGet("auto", "en", "what is 2+2 ?")).not.toBeNull();
  });

  it("scopes by language and model hint", () => {
    cacheSet("auto", "en", "hello", "hi", "claude-haiku");
    expect(cacheGet("auto", "ar", "hello")).toBeNull();
    expect(cacheGet("gpt-4o", "en", "hello")).toBeNull();
  });

  it("enforces LRU eviction (true LRU, not insertion order)", () => {
    // Fill cache to max
    const max = cacheStats().max;
    for (let i = 0; i < max; i++) cacheSet("auto", "en", `q${i}`, `a${i}`, "haiku");

    // Touch q0 to mark recent
    expect(cacheGet("auto", "en", "q0")?.response).toBe("a0");

    // Insert one more — q1 (the new oldest) should evict, NOT q0
    cacheSet("auto", "en", "qNEW", "aNEW", "haiku");
    expect(cacheGet("auto", "en", "q0")).not.toBeNull();
    expect(cacheGet("auto", "en", "q1")).toBeNull();
  });
});
