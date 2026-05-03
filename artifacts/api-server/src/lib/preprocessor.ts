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

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const FILLER_RX = new RegExp(
  "\\b(" + [...FILLER_EN, ...FILLER_AR].map(escapeRegex).join("|") + ")\\b[,!.\\s]*",
  "gi",
);

export function stripFillerWords(text: string): string {
  if (!config.enableFillerStripping) return text;
  const stripped = text.replace(FILLER_RX, " ").replace(/\s+/g, " ").trim();
  return stripped.length > 0 ? stripped : text;
}

export function minifyJson(text: string): string {
  if (!config.enableJsonMinify) return text;
  return text.replace(/```json\s*([\s\S]*?)\s*```/gi, (_full, body: string) => {
    try {
      return "```json\n" + JSON.stringify(JSON.parse(body)) + "\n```";
    } catch {
      return _full;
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
  if (!config.enableJsonToCsv) return { text, converted: false };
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
      // ignore
    }
    return full;
  });
  return { text: out, converted };
}

export function preprocessUserInput(text: string): { text: string; jsonToCsv: boolean } {
  let out = stripFillerWords(text);
  out = minifyJson(out);
  const csv = convertJsonBlocksToCsv(out);
  return { text: csv.text, jsonToCsv: csv.converted };
}
