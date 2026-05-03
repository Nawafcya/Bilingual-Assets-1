import { describe, it, expect } from "vitest";
import { countTokens, countMessagesTokens } from "../src/lib/tokens";

describe("token counter", () => {
  it("returns 0 for empty", async () => {
    expect(await countTokens("")).toBe(0);
  });

  it("counts approximately for English", async () => {
    const n = await countTokens("Hello world how are you today");
    expect(n).toBeGreaterThan(3);
    expect(n).toBeLessThan(15);
  });

  it("counts Arabic without crashing", async () => {
    const n = await countTokens("مرحبا بالعالم");
    expect(n).toBeGreaterThan(0);
  });

  it("handles 50KB stress input", async () => {
    const huge = "word ".repeat(10_000);
    const n = await countTokens(huge);
    expect(n).toBeGreaterThan(5000);
  });

  it("counts message arrays", async () => {
    const n = await countMessagesTokens([{ content: "hi" }, { content: "bye" }]);
    expect(n).toBeGreaterThan(2);
  });

  it("parallelizes message counting (fast for 100 messages)", async () => {
    const msgs = Array.from({ length: 100 }, (_, i) => ({ content: `message number ${i}` }));
    const t0 = Date.now();
    const n = await countMessagesTokens(msgs);
    const dt = Date.now() - t0;
    expect(n).toBeGreaterThan(100);
    expect(dt).toBeLessThan(1000); // should be near-instant after encoder load
  });
});
