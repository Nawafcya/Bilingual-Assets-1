import { describe, it, expect } from "vitest";
import { pruneByRelevance, rankBySimilarity } from "../src/lib/pruning";

const mk = (s: string) => ({ content: s });

describe("TF-IDF pruning", () => {
  it("returns all when below keep-recent threshold", () => {
    const msgs = [mk("hello"), mk("world")];
    const r = pruneByRelevance(msgs, "hello");
    expect(r.kept).toEqual(msgs);
    expect(r.pruned).toBe(0);
  });

  it("keeps recent messages always, prunes irrelevant older ones", () => {
    const msgs = [
      mk("the weather is nice today"),
      mk("I love pizza and pasta"),
      mk("my favorite color is blue"),
      mk("how do I encrypt data with AES"),
      mk("AES uses what key sizes"),
      mk("any examples in javascript"),
    ];
    const r = pruneByRelevance(msgs, "encryption with AES key");
    // Recent 2 always kept
    expect(r.kept.slice(-2)).toEqual([msgs[4], msgs[5]]);
    // Pizza/color should be pruned as irrelevant
    expect(r.kept.some(m => m.content.includes("pizza"))).toBe(false);
  });

  it("ranks similar docs higher", () => {
    const docs = [mk("apple banana cherry"), mk("car bike train"), mk("apple banana grape")];
    const ranked = rankBySimilarity("apple banana", docs);
    expect(ranked[0].similarity).toBeGreaterThan(ranked[1].similarity);
    expect(ranked[2].similarity).toBeGreaterThan(ranked[1].similarity);
  });

  it("handles empty messages list", () => {
    expect(rankBySimilarity("anything", [])).toEqual([]);
  });

  it("survives messages with only stopwords/punctuation", () => {
    const r = pruneByRelevance([mk("..."), mk("the the the"), mk("hello world")], "hello");
    expect(r.kept.length).toBeGreaterThan(0);
  });
});
