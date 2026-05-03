import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { logger } from "./logger";

interface Message {
  role: "user" | "assistant";
  content: string;
}

interface CompressionResult {
  compressedMessages: Message[];
  originalTokens: number;
  compressedTokens: number;
  compressionRatio: number;
}

interface ChatResult {
  response: string;
  originalTokens: number;
  compressedTokens: number;
  responseTokens: number;
  compressionRatio: number;
  estimatedCostSaved: number;
  redactedItems: string[];
}

const CHUNK_SIZE = 10;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function estimateCost(tokens: number, model: string): number {
  const pricing: Record<string, number> = {
    "gpt-4o": 0.0025 / 1000,
    "gpt-4o-mini": 0.00015 / 1000,
    "claude-sonnet": 0.003 / 1000,
    "claude-haiku": 0.00025 / 1000,
  };
  return tokens * (pricing[model] ?? 0.00015 / 1000);
}

function redactSensitiveData(text: string): { redacted: string; items: string[] } {
  const items: string[] = [];
  let redacted = text;

  const patterns: Array<{ regex: RegExp; label: string; replacement: string }> = [
    { regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, label: "email", replacement: "[EMAIL]" },
    { regex: /\b(\+?966|0)?5[0-9]{8}\b/g, label: "phone_sa", replacement: "[PHONE]" },
    { regex: /\b(\+?[0-9]{1,3})?[-. (]*[0-9]{3}[-. )]*[0-9]{3}[-. ]*[0-9]{4}\b/g, label: "phone", replacement: "[PHONE]" },
    { regex: /\b[0-9]{10,}\b/g, label: "id_number", replacement: "[ID]" },
    { regex: /\b(IBAN|iban)\s*:?\s*[A-Z]{2}[0-9]{2}[A-Z0-9]{4,}\b/g, label: "iban", replacement: "[IBAN]" },
    { regex: /\b[0-9]{4}[-\s]?[0-9]{4}[-\s]?[0-9]{4}[-\s]?[0-9]{4}\b/g, label: "card_number", replacement: "[CARD]" },
  ];

  for (const { regex, label, replacement } of patterns) {
    const matches = redacted.match(regex);
    if (matches && matches.length > 0) {
      items.push(label);
      redacted = redacted.replace(regex, replacement);
    }
  }

  return { redacted, items };
}

async function summarizeChunk(messages: Message[], model: "gpt-4o-mini" | "claude-haiku"): Promise<string> {
  const text = messages.map(m => `${m.role}: ${m.content}`).join("\n");
  const prompt = `Summarize the following conversation excerpt into a concise, information-dense summary that preserves all key facts, decisions, context, and technical details. Keep it under 200 words:\n\n${text}`;

  if (model === "claude-haiku") {
    if (!process.env.ANTHROPIC_API_KEY) return text;
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const response = await client.messages.create({
      model: "claude-haiku-4-5",
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    });
    const block = response.content[0];
    return block.type === "text" ? block.text : text;
  } else {
    if (!process.env.OPENAI_API_KEY) return text;
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const response = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 300,
    });
    return response.choices[0]?.message?.content ?? text;
  }
}

export async function compressMessages(messages: Message[]): Promise<CompressionResult> {
  if (messages.length <= CHUNK_SIZE) {
    const totalText = messages.map(m => m.content).join(" ");
    const tokens = estimateTokens(totalText);
    return {
      compressedMessages: messages,
      originalTokens: tokens,
      compressedTokens: tokens,
      compressionRatio: 1,
    };
  }

  const originalText = messages.map(m => m.content).join(" ");
  const originalTokens = estimateTokens(originalText);

  const recentMessages = messages.slice(-CHUNK_SIZE);
  const olderMessages = messages.slice(0, -CHUNK_SIZE);

  const chunks: Message[][] = [];
  for (let i = 0; i < olderMessages.length; i += CHUNK_SIZE) {
    chunks.push(olderMessages.slice(i, i + CHUNK_SIZE));
  }

  const summaries: Message[] = [];
  for (const chunk of chunks) {
    try {
      const summary = await summarizeChunk(chunk, "gpt-4o-mini");
      summaries.push({ role: "assistant", content: `[CONTEXT SUMMARY]: ${summary}` });
    } catch (err) {
      logger.warn({ err }, "Failed to summarize chunk, keeping original");
      summaries.push(...chunk);
    }
  }

  const compressedMessages = [...summaries, ...recentMessages];
  const compressedText = compressedMessages.map(m => m.content).join(" ");
  const compressedTokens = estimateTokens(compressedText);
  const compressionRatio = originalTokens > 0 ? compressedTokens / originalTokens : 1;

  return { compressedMessages, originalTokens, compressedTokens, compressionRatio };
}

export async function sendChatWithRLM(params: {
  messages: Message[];
  newMessage: string;
  model: string;
  language: string;
  enableCompression: boolean;
  enableRedaction: boolean;
}): Promise<ChatResult> {
  const { messages, newMessage, model, language, enableCompression, enableRedaction } = params;

  let processedMessage = newMessage;
  let redactedItems: string[] = [];

  if (enableRedaction) {
    const result = redactSensitiveData(newMessage);
    processedMessage = result.redacted;
    redactedItems = result.items;
  }

  const allMessages: Message[] = [...messages, { role: "user", content: processedMessage }];

  let originalTokens = estimateTokens(allMessages.map(m => m.content).join(" "));
  let compressedTokens = originalTokens;
  let compressionRatio = 1;
  let messagesToSend = allMessages;

  if (enableCompression && allMessages.length > CHUNK_SIZE) {
    try {
      const compressed = await compressMessages(allMessages.slice(0, -1));
      messagesToSend = [...compressed.compressedMessages, { role: "user", content: processedMessage }];
      originalTokens = compressed.originalTokens + estimateTokens(processedMessage);
      compressedTokens = compressed.compressedTokens + estimateTokens(processedMessage);
      compressionRatio = compressed.compressionRatio;
    } catch (err) {
      logger.warn({ err }, "Compression failed, using original messages");
    }
  }

  const systemPrompt = language === "ar"
    ? "أنت مساعد ذكاء اصطناعي متخصص في مساعدة الشركات والحكومات. أجب باللغة العربية بشكل واضح ومهني."
    : "You are a professional AI assistant specializing in enterprise and government workflows. Respond clearly and professionally.";

  let responseText = "";
  let responseTokens = 0;

  const hasOpenAI = !!process.env.OPENAI_API_KEY;
  const hasAnthropic = !!process.env.ANTHROPIC_API_KEY;
  if (!hasOpenAI && !hasAnthropic) {
    const fallback = language === "ar"
      ? `هذا رد تجريبي. لتفعيل الذكاء الاصطناعي بشكل كامل، يرجى إضافة مفتاح OPENAI_API_KEY أو ANTHROPIC_API_KEY في إعدادات المشروع.\n\nاستلمت رسالتك: "${processedMessage.slice(0, 200)}"`
      : `This is a demo response. To enable full AI functionality, add OPENAI_API_KEY or ANTHROPIC_API_KEY to your project secrets.\n\nReceived: "${processedMessage.slice(0, 200)}"`;
    return {
      response: fallback,
      originalTokens,
      compressedTokens,
      responseTokens: estimateTokens(fallback),
      compressionRatio,
      estimatedCostSaved: 0,
      redactedItems,
    };
  }

  if (model.startsWith("claude")) {
    if (!hasAnthropic) {
      throw new Error("ANTHROPIC_API_KEY is not configured");
    }
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const claudeModel = model === "claude-sonnet" ? "claude-sonnet-4-5" : "claude-haiku-4-5";
    const response = await client.messages.create({
      model: claudeModel,
      max_tokens: 2048,
      system: systemPrompt,
      messages: messagesToSend.map(m => ({ role: m.role, content: m.content })),
    });
    const block = response.content[0];
    responseText = block.type === "text" ? block.text : "";
    responseTokens = response.usage.output_tokens;
    compressedTokens = response.usage.input_tokens;
  } else {
    if (!hasOpenAI) {
      throw new Error("OPENAI_API_KEY is not configured");
    }
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const openaiModel = model === "gpt-4o" ? "gpt-4o" : "gpt-4o-mini";
    const response = await client.chat.completions.create({
      model: openaiModel,
      messages: [
        { role: "system", content: systemPrompt },
        ...messagesToSend.map(m => ({ role: m.role as "user" | "assistant", content: m.content })),
      ],
      max_tokens: 2048,
    });
    responseText = response.choices[0]?.message?.content ?? "";
    responseTokens = response.usage?.completion_tokens ?? estimateTokens(responseText);
    compressedTokens = response.usage?.prompt_tokens ?? compressedTokens;
    originalTokens = Math.max(originalTokens, compressedTokens);
  }

  const tokensSaved = originalTokens - compressedTokens;
  const estimatedCostSaved = Math.max(0, estimateCost(tokensSaved, model));

  return {
    response: responseText,
    originalTokens,
    compressedTokens,
    responseTokens,
    compressionRatio,
    estimatedCostSaved,
    redactedItems,
  };
}
