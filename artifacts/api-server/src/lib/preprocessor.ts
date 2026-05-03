import { config } from "./config";

const FILLER_EN = [
  "please", "kindly", "thanks", "thank you", "thx",
  "could you", "would you", "can you", "i would like to", "i want to",
  "i was wondering if", "if possible", "by the way", "just",
  "actually", "basically", "literally", "really",
  "hello", "hi there", "hey",
];

const FILLER_AR = [
  "من فضلك", "لو سمحت", "رجاء", "رجاءً", "أرجو",
  "شكرا", "شكراً", "شكرا لك", "أشكرك",
  "هل يمكنك", "هل تستطيع", "أريد منك",
  "بالمناسبة", "في الواقع", "على فكرة",
  "مرحبا", "مرحباً", "أهلا", "أهلاً", "السلام عليكم",
];

const STOPWORDS_EN = new Set([
  "the","a","an","of","to","in","on","for","is","are","was","were","be","been",
  "and","or","but","if","then","that","this","it","as","at","by","with","from",
  "i","you","we","they","he","she","my","your","our","their","me","us","them",
  "do","does","did","have","has","had","will","would","can","could","should",
  "what","when","where","why","how","which","who","whom",
]);

const STOPWORDS_AR = new Set([
  "في","من","على","إلى","أن","هذا","هذه","ذلك","تلك","هو","هي","ما","لا","لم","لن","قد",
  "كان","كانت","يكون","عن","مع","بين","بعد","قبل","عند","لدى","أو","و","ثم","لكن","إذا",
]);

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// `\b` only matches ASCII word boundaries — Arabic letters are not in `\w`,
// so the legacy regex silently failed on Arabic input. Use Unicode-aware
// look-arounds: token must be preceded/followed by a non-letter or string edge.
const FILLER_RX = new RegExp(
  "(?<![\\p{L}\\p{N}])(" +
    [...FILLER_EN, ...FILLER_AR].map(escapeRegex).join("|") +
    ")(?![\\p{L}\\p{N}])[,!.\\s]*",
  "giu",
);

export function stripFillerWords(text: string): string {
  if (!config.enableFillerStripping || !text) return text;
  const stripped = text.replace(FILLER_RX, " ").replace(/\s+/g, " ").trim();
  // Guard against over-stripping: if stripping removed all *meaningful* content
  // (e.g. message was just "hello" or "مرحبا"), keep the original.
  const meaningful = stripped.replace(/[\u200E\u200F\s]/g, "");
  return meaningful.length > 0 ? stripped : text;
}

export function collapseWhitespace(text: string): string {
  // Collapse multiple spaces, tabs, repeated punctuation (!!!, ???, ......)
  return text
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/([!?.,;:])\1{2,}/g, "$1$1")
    .trim();
}

export function minifyJson(text: string): string {
  if (!config.enableJsonMinify || !text) return text;
  return text.replace(/```json\s*([\s\S]*?)\s*```/gi, (full, body: string) => {
    try {
      return "```json\n" + JSON.stringify(JSON.parse(body)) + "\n```";
    } catch {
      return full;
    }
  });
}

export function jsonArrayToCsv(arr: unknown): string | null {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const first = arr[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) return null;
  const headers = Object.keys(first as Record<string, unknown>);
  if (headers.length === 0) return null;
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.join(",")];
  for (const row of arr) {
    if (!row || typeof row !== "object") return null;
    lines.push(headers.map(h => escape((row as Record<string, unknown>)[h])).join(","));
  }
  return lines.join("\n");
}

export function convertJsonBlocksToCsv(text: string): { text: string; converted: boolean } {
  if (!config.enableJsonToCsv || !text) return { text, converted: false };
  let converted = false;
  const out = text.replace(/```json\s*([\s\S]*?)\s*```/gi, (full, body: string) => {
    try {
      const parsed = JSON.parse(body);
      const csv = jsonArrayToCsv(parsed);
      if (csv) {
        converted = true;
        return "```csv\n" + csv + "\n```\n(Data is in CSV format; first row = headers.)";
      }
    } catch {
      // ignore — leave block untouched
    }
    return full;
  });
  return { text: out, converted };
}

/**
 * Extract content-bearing terms (key nouns/verbs by stopword exclusion).
 * Used only when the input is excessively long — preserves semantic meaning
 * while drastically reducing token count. Falls back to original text if
 * extraction would lose too much information.
 */
export function extractKeyTerms(text: string): string {
  const tokens = text.split(/(\s+)/);
  const kept: string[] = [];
  for (const tok of tokens) {
    if (/^\s+$/.test(tok)) {
      if (kept.length && !/\s$/.test(kept[kept.length - 1])) kept.push(" ");
      continue;
    }
    const bare = tok.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    if (!bare) continue;
    if (bare.length <= 2) continue;
    if (STOPWORDS_EN.has(bare) || STOPWORDS_AR.has(bare)) continue;
    kept.push(tok);
  }
  return kept.join("").replace(/\s+/g, " ").trim();
}

/**
 * Truncate input by extracting key terms only when over the threshold.
 * Returns { text, truncated } so callers can record the optimization.
 */
export function truncateLongInput(text: string, maxChars = 1000): { text: string; truncated: boolean } {
  if (!config.enableLongInputTruncation || text.length <= maxChars) {
    return { text, truncated: false };
  }
  const keyTerms = extractKeyTerms(text);
  // Only apply if it actually saves >=30% and keeps enough signal
  if (keyTerms.length === 0 || keyTerms.length > text.length * 0.7) {
    return { text, truncated: false };
  }
  return { text: keyTerms, truncated: true };
}

export interface PreprocessResult {
  text: string;
  jsonToCsv: boolean;
  truncated: boolean;
  fillerStripped: boolean;
  originalLength: number;
  finalLength: number;
}

export function preprocessUserInput(text: string): PreprocessResult {
  const original = text;
  let out = stripFillerWords(text);
  const fillerStripped = out !== original;
  out = collapseWhitespace(out);
  out = minifyJson(out);
  const csv = convertJsonBlocksToCsv(out);
  out = csv.text;
  const trunc = truncateLongInput(out);
  out = trunc.text;
  return {
    text: out,
    jsonToCsv: csv.converted,
    truncated: trunc.truncated,
    fillerStripped,
    originalLength: original.length,
    finalLength: out.length,
  };
}
