/**
 * Gisting: replace verbose natural-language system prompts with a compressed
 * key-value "command syntax" that modern LLMs parse just as well but at
 * roughly 3-5x fewer tokens.
 *
 * The grammar key tells the model how to read the codes once. After that,
 * every subsequent message reuses the codes for free.
 */

export interface GistContext {
  language: "ar" | "en";
  domain?: "general" | "encryption" | "redaction" | "asset";
  style?: "concise" | "detailed";
  format?: "md" | "plain" | "json";
}

/**
 * Per-call prompt: just the codes. Modern LLMs (Claude, GPT-4, Llama-3+)
 * parse `LANG=en;FMT=md;STYLE=concise` natively.
 */
export function buildGistedSystemPrompt(ctx: GistContext): string {
  const lang = ctx.language;
  const fmt = ctx.format ?? "md";
  const style = ctx.style ?? "concise";
  const dom = ctx.domain ?? "gen";
  return `[CTX]LANG=${lang};FMT=${fmt};STYLE=${style};DOM=${dom};PII=redact`;
}

/**
 * Optional: prepend ONCE per conversation so the model fully internalizes the
 * compressed syntax. After the first turn, subsequent calls reuse codes for free.
 */
export function buildGrammarKey(language: "ar" | "en"): string {
  return language === "ar"
    ? "[مفتاح] LANG=لغة FMT=تنسيق STYLE=أسلوب DOM=مجال PII=إخفاء"
    : "[KEY] LANG=lang FMT=fmt STYLE=style DOM=domain PII=redact";
}

/**
 * Verbose baseline (kept for benchmark comparison).
 */
export function buildVerboseSystemPrompt(language: "ar" | "en"): string {
  return language === "ar"
    ? "أنت مساعد ذكاء اصطناعي متخصص في مساعدة الشركات والحكومات. أجب باللغة العربية بشكل واضح ومهني، مع احترام خصوصية البيانات الحساسة وعدم تخمين المعلومات السرية. استخدم تنسيق Markdown عند الحاجة."
    : "You are a professional AI assistant specializing in enterprise and government workflows. Respond clearly and professionally, respect sensitive data privacy, never guess confidential information, and use Markdown formatting where appropriate.";
}
