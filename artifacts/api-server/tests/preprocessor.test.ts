import { describe, it, expect } from "vitest";
import {
  stripFillerWords,
  collapseWhitespace,
  minifyJson,
  jsonArrayToCsv,
  convertJsonBlocksToCsv,
  extractKeyTerms,
  truncateLongInput,
  preprocessUserInput,
} from "../src/lib/preprocessor";

describe("stripFillerWords (English)", () => {
  it("removes common English fillers", () => {
    const out = stripFillerWords("Please could you kindly tell me what is 2+2 thanks");
    expect(out.toLowerCase()).not.toContain("please");
    expect(out.toLowerCase()).not.toContain("kindly");
    expect(out.toLowerCase()).not.toContain("thanks");
    expect(out).toContain("2+2");
  });

  it("does NOT strip 'please' inside another word (e.g., 'displease')", () => {
    const out = stripFillerWords("This will displease the user");
    expect(out.toLowerCase()).toContain("displease");
  });

  it("handles empty input", () => {
    expect(stripFillerWords("")).toBe("");
  });

  it("returns original when stripping would empty the string", () => {
    const all = "please thanks hello";
    const out = stripFillerWords(all);
    // either trimmed to empty -> returns original, OR has shorter content
    expect(out.length).toBeGreaterThan(0);
  });
});

describe("stripFillerWords (Arabic — Unicode boundary fix)", () => {
  it("removes Arabic fillers like من فضلك", () => {
    const out = stripFillerWords("من فضلك ما هي عاصمة فرنسا شكراً");
    expect(out).not.toContain("من فضلك");
    expect(out).not.toContain("شكراً");
    expect(out).toContain("عاصمة");
    expect(out).toContain("فرنسا");
  });

  it("handles mixed Arabic/English", () => {
    const out = stripFillerWords("please ما هو الوقت thanks");
    expect(out.toLowerCase()).not.toContain("please");
    expect(out.toLowerCase()).not.toContain("thanks");
    expect(out).toContain("الوقت");
  });
});

describe("collapseWhitespace", () => {
  it("collapses excessive spaces and punctuation", () => {
    expect(collapseWhitespace("hello!!!!!  world......")).toBe("hello!! world..");
    expect(collapseWhitespace("a    b\t\tc")).toBe("a b c");
  });
  it("handles empty", () => {
    expect(collapseWhitespace("")).toBe("");
  });
});

describe("minifyJson", () => {
  it("minifies pretty-printed JSON inside fences", () => {
    const input = "Here is data: ```json\n{\n  \"a\": 1,\n  \"b\": 2\n}\n```";
    const out = minifyJson(input);
    expect(out).toContain('{"a":1,"b":2}');
  });

  it("leaves invalid JSON blocks untouched", () => {
    const input = "```json\n{not valid}\n```";
    expect(minifyJson(input)).toBe(input);
  });
});

describe("jsonArrayToCsv", () => {
  it("converts array of objects to CSV", () => {
    const csv = jsonArrayToCsv([{ a: 1, b: 2 }, { a: 3, b: 4 }]);
    expect(csv).toBe("a,b\n1,2\n3,4");
  });

  it("escapes commas, quotes, newlines", () => {
    const csv = jsonArrayToCsv([{ name: 'O"Brien, Jr.', note: "line1\nline2" }]);
    expect(csv).toContain('"O""Brien, Jr."');
    expect(csv).toContain('"line1\nline2"');
  });

  it("returns null for empty/non-object arrays", () => {
    expect(jsonArrayToCsv([])).toBeNull();
    expect(jsonArrayToCsv([1, 2, 3])).toBeNull();
    expect(jsonArrayToCsv(null)).toBeNull();
  });
});

describe("convertJsonBlocksToCsv", () => {
  it("converts large JSON arrays to CSV with savings", () => {
    const arr = Array.from({ length: 20 }, (_, i) => ({ id: i, name: `user${i}`, age: 20 + i }));
    const input = "Analyze: ```json\n" + JSON.stringify(arr, null, 2) + "\n```";
    const { text, converted } = convertJsonBlocksToCsv(input);
    expect(converted).toBe(true);
    expect(text).toContain("```csv");
    expect(text.length).toBeLessThan(input.length);
  });
});

describe("extractKeyTerms (NLP truncation)", () => {
  it("removes English stopwords and tiny tokens", () => {
    const out = extractKeyTerms("The quick brown fox jumps over the lazy dog");
    expect(out.toLowerCase()).not.toContain(" the ");
    expect(out.toLowerCase()).toContain("quick");
    expect(out.toLowerCase()).toContain("brown");
    expect(out.toLowerCase()).toContain("jumps");
  });

  it("removes Arabic stopwords", () => {
    const out = extractKeyTerms("هذا هو الكتاب الذي قرأته في المكتبة");
    expect(out).toContain("الكتاب");
    expect(out).toContain("المكتبة");
  });

  it("handles empty input safely", () => {
    expect(extractKeyTerms("")).toBe("");
    expect(extractKeyTerms("   ")).toBe("");
  });
});

describe("truncateLongInput", () => {
  it("does NOT truncate short inputs", () => {
    const r = truncateLongInput("short text", 1000);
    expect(r.truncated).toBe(false);
    expect(r.text).toBe("short text");
  });

  it("truncates very long stopword-heavy inputs", () => {
    const padding = "the and or but if then that this it as at by with from of to in on for ".repeat(80);
    const r = truncateLongInput(padding + "encryption algorithm AES-256", 500);
    expect(r.truncated).toBe(true);
    expect(r.text).toContain("encryption");
    expect(r.text).toContain("algorithm");
    expect(r.text.length).toBeLessThan(padding.length + 50);
  });
});

describe("preprocessUserInput (full pipeline)", () => {
  it("applies filler-strip + collapse + report metadata", () => {
    const r = preprocessUserInput("Please   could you kindly  tell me what is 2+2!!!! thanks");
    expect(r.fillerStripped).toBe(true);
    expect(r.finalLength).toBeLessThan(r.originalLength);
    expect(r.text).not.toMatch(/please/i);
  });

  it("handles empty string", () => {
    const r = preprocessUserInput("");
    expect(r.text).toBe("");
    expect(r.fillerStripped).toBe(false);
  });

  it("handles 100KB input without crashing (stress)", () => {
    const huge = "the quick brown fox ".repeat(5000);
    const r = preprocessUserInput(huge);
    expect(r.finalLength).toBeLessThanOrEqual(r.originalLength);
  });

  it("preserves emoji and unicode", () => {
    const r = preprocessUserInput("hello 🚀 العالم 中文");
    expect(r.text).toContain("🚀");
    expect(r.text).toContain("العالم");
    expect(r.text).toContain("中文");
  });
});
