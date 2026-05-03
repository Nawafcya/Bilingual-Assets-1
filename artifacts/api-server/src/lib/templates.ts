/**
 * Speculative templating: pattern-match common requests against
 * pre-computed responses. When matched, we skip the LLM entirely
 * (zero tokens spent, sub-millisecond latency).
 *
 * This is the cheapest possible "model" — a regex.
 */

export interface TemplateMatch {
  response: string;
  templateId: string;
}

interface Template {
  id: string;
  test: RegExp;
  build: (match: RegExpMatchArray, language: "ar" | "en") => string;
}

const TEMPLATES: Template[] = [
  {
    id: "encrypt-aes",
    test: /\b(encrypt|encryption|تشفير)\b.*\b(aes[-\s]?256|aes)\b/i,
    build: (_m, lang) =>
      lang === "ar"
        ? "استخدم AES-256-GCM مع IV عشوائي 96-bit و authentication tag 128-bit. لا تعد استخدام nonce. خزّن المفتاح في KMS."
        : "Use AES-256-GCM with a random 96-bit IV and 128-bit auth tag. Never reuse a nonce for the same key. Store keys in a KMS.",
  },
  {
    id: "redact-pii",
    test: /\b(redact|remove|hide|mask|إخفاء|حذف)\b.*\b(pii|email|phone|ssn|بيانات\s+شخصية)\b/i,
    build: (_m, lang) =>
      lang === "ar"
        ? "النظام يخفي PII تلقائياً قبل إرسال الطلب: البريد، الهاتف، الرقم الوطني، أرقام البطاقات. تحقق من قائمة `redactedItems` في الرد."
        : "The system auto-redacts PII before sending: emails, phone numbers, national IDs, card numbers. Check `redactedItems` in the response.",
  },
  {
    id: "greeting",
    test: /^(hi|hello|hey|salam|مرحبا|اهلا|السلام\s+عليكم)\s*[!.?]*$/i,
    build: (_m, lang) =>
      lang === "ar" ? "أهلاً! كيف أساعدك؟" : "Hi! How can I help?",
  },
  {
    id: "thanks",
    test: /^(thanks|thank\s+you|thx|شكرا|شكراً|شكرا\s+لك)\s*[!.?]*$/i,
    build: (_m, lang) => (lang === "ar" ? "العفو!" : "You're welcome!"),
  },
  {
    id: "what-is-rlm",
    test: /\bwhat\s+is\s+rlm\b|\bما\s+هو\s+rlm\b/i,
    build: (_m, lang) =>
      lang === "ar"
        ? "RLM = Recursive Language Model. يضغط المحادثات الطويلة عبر تلخيص متكرر، يقلل التكلفة 70%+."
        : "RLM = Recursive Language Model. Compresses long conversations via recursive summarization, cuts cost 70%+.",
  },
];

export function tryTemplate(
  userMessage: string,
  language: "ar" | "en",
): TemplateMatch | null {
  const trimmed = userMessage.trim();
  if (!trimmed || trimmed.length > 200) return null; // only match short queries
  for (const tpl of TEMPLATES) {
    const m = trimmed.match(tpl.test);
    if (m) return { response: tpl.build(m, language), templateId: tpl.id };
  }
  return null;
}

export function listTemplates(): string[] {
  return TEMPLATES.map(t => t.id);
}
