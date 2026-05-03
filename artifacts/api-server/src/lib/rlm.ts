import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { logger } from "./logger";
import { MODELS, type ModelInfo, isProviderAvailable, getAvailableModels, routeModel, estimateComplexity } from "./router";
import { preprocessUserInput } from "./preprocessor";
import { cacheGetSimilar, cacheSet } from "./cache";
import { pruneByRelevance } from "./pruning";
import { countTokens, countMessagesTokens } from "./tokens";
import { pruneByInformationDensity } from "./density";
import { buildGistedSystemPrompt } from "./gisting";
import { tryTemplate } from "./templates";
import { BudgetMonitor, applyCompressionLevel, type CompressionLevel } from "./budget";
import { withCircuitBreaker, isProviderHealthy, CircuitOpenError } from "./circuit-breaker";
import { config } from "./config";
import { applyBudgetDowngrade, recordSpend, dollarsForModel, BudgetExceededError } from "./session-budget";

// Process-wide budget monitor (persists across requests within a process)
const globalBudget = new BudgetMonitor(Number(process.env.TOKEN_BUDGET ?? 1_000_000));
export function getBudgetSnapshot() {
  return globalBudget.snapshot();
}

function scoreModelForComplexity(m: ModelInfo, complexity: "simple" | "medium" | "complex"): number {
  const costScore = m.costPer1kTokens === 0 ? 10 : Math.max(1, 10 - m.costPer1kTokens * 2000);
  const qualityWeight = complexity === "complex" ? 3 : complexity === "medium" ? 2 : 1;
  const speedWeight = complexity === "simple" ? 3 : 2;
  return m.qualityScore * qualityWeight + m.speedScore * speedWeight + costScore * 2 + (m.openSource ? 5 : 0);
}

export interface Message {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface CompressionResult {
  compressedMessages: Message[];
  originalTokens: number;
  compressedTokens: number;
  tokensSaved: number;
  compressionRatio: number;
  estimatedCostSaved: number;
  redactedItems: string[];
}

export interface QuantumCandidate {
  model: string;
  score: number;
  latencyMs: number;
}

export interface ChatResult {
  response: string;
  routedTo: string;
  routingReason: string;
  originalTokens: number;
  compressedTokens: number;
  responseTokens: number;
  compressionRatio: number;
  estimatedCostSaved: number;
  speedupFactor: number;
  redactedItems: string[];
  quantumCandidates?: QuantumCandidate[];
  cacheHit?: boolean;
  optimizations?: string[];
  templateHit?: boolean;
  compressionLevel?: CompressionLevel;
  budgetUtilizationPct?: number;
  sessionBudget?: import("./session-budget").SessionBudgetSnapshot;
}

const CHUNK_SIZE = 10;

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function estimateCost(tokens: number, modelId: string): number {
  const m = MODELS.find(x => x.id === modelId);
  return tokens * ((m?.costPer1kTokens ?? 0.00015) / 1000);
}

export function redactSensitiveData(text: string): { redacted: string; items: string[] } {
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
    if (regex.test(redacted)) {
      items.push(label);
      redacted = redacted.replace(regex, replacement);
    }
  }

  return { redacted, items };
}

async function summarizeChunk(messages: Message[]): Promise<string> {
  const text = messages.map(m => `${m.role}: ${m.content}`).join("\n");
  const prompt = `Summarize the following conversation excerpt into a concise, information-dense summary preserving all key facts, decisions, context, and technical details. Keep under 200 words:\n\n${text}`;

  if (process.env.OPENAI_API_KEY) {
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const response = await client.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 300,
    });
    return response.choices[0]?.message?.content ?? text;
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const response = await client.messages.create({
      model: "claude-haiku-4-5",
      max_tokens: 300,
      messages: [{ role: "user", content: prompt }],
    });
    const block = response.content[0];
    return block.type === "text" ? block.text : text;
  }
  if (process.env.OLLAMA_BASE_URL) {
    const r = await fetch(`${process.env.OLLAMA_BASE_URL}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: process.env.OLLAMA_MODEL ?? "llama3", prompt, stream: false }),
    });
    if (r.ok) {
      const data = await r.json() as { response?: string };
      return data.response ?? text;
    }
  }
  return text;
}

export async function compressMessages(messages: Message[], enableRedaction: boolean = true): Promise<CompressionResult> {
  let processed = messages;
  const allRedacted = new Set<string>();
  if (enableRedaction) {
    processed = messages.map(m => {
      const r = redactSensitiveData(m.content);
      r.items.forEach(i => allRedacted.add(i));
      return { ...m, content: r.redacted };
    });
  }

  const originalText = processed.map(m => m.content).join(" ");
  const originalTokens = estimateTokens(originalText);

  if (processed.length <= CHUNK_SIZE) {
    return {
      compressedMessages: processed,
      originalTokens,
      compressedTokens: originalTokens,
      tokensSaved: 0,
      compressionRatio: 1,
      estimatedCostSaved: 0,
      redactedItems: [...allRedacted],
    };
  }

  const recent = processed.slice(-CHUNK_SIZE);
  const older = processed.slice(0, -CHUNK_SIZE);
  const chunks: Message[][] = [];
  for (let i = 0; i < older.length; i += CHUNK_SIZE) chunks.push(older.slice(i, i + CHUNK_SIZE));

  const summaries: Message[] = [];
  for (const chunk of chunks) {
    try {
      const summary = await summarizeChunk(chunk);
      summaries.push({ role: "assistant", content: `[CONTEXT SUMMARY]: ${summary}` });
    } catch (err) {
      logger.warn({ err }, "Chunk summarization failed");
      summaries.push(...chunk);
    }
  }

  const compressed = [...summaries, ...recent];
  const compressedText = compressed.map(m => m.content).join(" ");
  const compressedTokens = estimateTokens(compressedText);
  const tokensSaved = Math.max(0, originalTokens - compressedTokens);
  const ratio = originalTokens > 0 ? compressedTokens / originalTokens : 1;
  const estimatedCostSaved = estimateCost(tokensSaved, "gpt-4o");

  return {
    compressedMessages: compressed,
    originalTokens,
    compressedTokens,
    tokensSaved,
    compressionRatio: ratio,
    estimatedCostSaved,
    redactedItems: [...allRedacted],
  };
}

async function callOpenAI(model: string, system: string, messages: Message[]): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const openaiModel = model === "gpt-4o" ? "gpt-4o" : "gpt-4o-mini";
  const response = await client.chat.completions.create({
    model: openaiModel,
    messages: [
      { role: "system", content: system },
      ...messages.map(m => ({ role: m.role, content: m.content })),
    ],
    max_tokens: 2048,
  });
  return {
    text: response.choices[0]?.message?.content ?? "",
    inputTokens: response.usage?.prompt_tokens ?? estimateTokens(messages.map(m => m.content).join(" ")),
    outputTokens: response.usage?.completion_tokens ?? estimateTokens(response.choices[0]?.message?.content ?? ""),
  };
}

async function callAnthropic(model: string, system: string, messages: Message[]): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const claudeModel = model === "claude-sonnet" ? "claude-sonnet-4-5" : "claude-haiku-4-5";
  const response = await client.messages.create({
    model: claudeModel,
    max_tokens: 2048,
    system,
    messages: messages
      .filter((m): m is Message & { role: "user" | "assistant" } => m.role !== "system")
      .map(m => ({ role: m.role, content: m.content })),
  });
  const block = response.content[0];
  return {
    text: block.type === "text" ? block.text : "",
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
}

async function callOllama(system: string, messages: Message[]): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const baseUrl = process.env.OLLAMA_BASE_URL!;
  const ollamaModel = process.env.OLLAMA_MODEL ?? "llama3";
  const r = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: ollamaModel,
      stream: false,
      messages: [{ role: "system", content: system }, ...messages],
    }),
  });
  if (!r.ok) throw new Error(`Ollama error: ${r.status}`);
  const data = await r.json() as { message?: { content?: string }; eval_count?: number; prompt_eval_count?: number };
  return {
    text: data.message?.content ?? "",
    inputTokens: data.prompt_eval_count ?? estimateTokens(messages.map(m => m.content).join(" ")),
    outputTokens: data.eval_count ?? estimateTokens(data.message?.content ?? ""),
  };
}

async function callVLLM(system: string, messages: Message[]): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const baseUrl = process.env.VLLM_BASE_URL!;
  const vllmModel = process.env.VLLM_MODEL ?? "mistralai/Mistral-7B-Instruct-v0.2";
  const r = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(process.env.VLLM_API_KEY ? { Authorization: `Bearer ${process.env.VLLM_API_KEY}` } : {}),
    },
    body: JSON.stringify({
      model: vllmModel,
      messages: [{ role: "system", content: system }, ...messages],
      max_tokens: 2048,
    }),
  });
  if (!r.ok) throw new Error(`vLLM error: ${r.status}`);
  const data = await r.json() as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const text = data.choices?.[0]?.message?.content ?? "";
  return {
    text,
    inputTokens: data.usage?.prompt_tokens ?? estimateTokens(messages.map(m => m.content).join(" ")),
    outputTokens: data.usage?.completion_tokens ?? estimateTokens(text),
  };
}

async function dispatchToProvider(provider: ModelInfo["provider"], modelId: string, system: string, messages: Message[]) {
  return withCircuitBreaker(provider, () => {
    switch (provider) {
      case "openai": return callOpenAI(modelId, system, messages);
      case "anthropic": return callAnthropic(modelId, system, messages);
      case "ollama": return callOllama(system, messages);
      case "vllm": return callVLLM(system, messages);
    }
  });
}

/**
 * Dispatches to the chosen model, falling back to next-best healthy candidates
 * if the chosen provider is short-circuited or its call fails. Used by the
 * normal (non-quantum) routing path. Records each fallback into `optimizations`.
 *
 * Returns the actually-used candidate alongside the result so the caller can
 * report routedTo / cost based on the survivor, not the original choice.
 */
async function dispatchWithFailover(
  primary: ModelInfo,
  candidates: ModelInfo[],
  system: string,
  messages: Message[],
  optimizations: string[],
): Promise<{ result: { text: string; inputTokens: number; outputTokens: number }; usedModel: ModelInfo; failedModels: string[] }> {
  // Build attempt order: primary first, then any healthy alternates from the
  // same available-models pool, ranked by their score for this complexity.
  const ordered: ModelInfo[] = [primary];
  for (const c of candidates) {
    if (c.id !== primary.id && !ordered.find(x => x.id === c.id)) ordered.push(c);
  }

  const failedModels: string[] = [];
  let lastError: unknown = null;

  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i]!;
    const isFallback = i > 0;

    // Pre-flight: if breaker is open AND failover is disabled, surface a clear error
    if (!isProviderHealthy(m.provider)) {
      if (!config.enableProviderFailover) {
        throw new CircuitOpenError(m.provider, Date.now());
      }
      // Skip silently — try next candidate
      optimizations.push(`cb-skip(${m.provider})`);
      failedModels.push(m.id);
      continue;
    }

    try {
      const result = await dispatchToProvider(m.provider, m.id, system, messages);
      if (isFallback) {
        optimizations.push(`failover(${m.id})`);
        logger.info({ from: primary.id, to: m.id, failedModels }, "circuit-breaker: failover succeeded");
      }
      return { result, usedModel: m, failedModels };
    } catch (err) {
      lastError = err;
      failedModels.push(m.id);
      if (err instanceof CircuitOpenError) {
        optimizations.push(`cb-open(${m.provider})`);
      } else {
        optimizations.push(`provider-error(${m.id})`);
      }
      logger.warn({ provider: m.provider, model: m.id, err: err instanceof Error ? err.message : String(err) }, "provider call failed; trying next");
      if (!config.enableProviderFailover) throw err;
    }
  }

  throw lastError ?? new Error("All providers failed and no fallback available");
}

function scoreResponse(text: string): number {
  if (!text) return 0;
  const length = text.length;
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0).length;
  const lengthScore = Math.min(10, length / 100);
  const structureScore = Math.min(5, sentences / 2);
  return lengthScore + structureScore;
}

export async function sendChatWithRLM(params: {
  messages: Message[];
  newMessage: string;
  model: string;
  language: string;
  enableCompression: boolean;
  enableRedaction: boolean;
  userId?: string;
}): Promise<ChatResult> {
  const { messages, newMessage, model, language, enableCompression, enableRedaction, userId } = params;

  const optimizations: string[] = [];

  // 1. Local preprocessing: filler-word strip + whitespace + JSON minify + CSV + long-input truncation
  const pre = preprocessUserInput(newMessage);
  let processedMessage = pre.text;
  if (pre.fillerStripped) optimizations.push("filler-strip");
  if (pre.jsonToCsv) optimizations.push("json-to-csv");
  if (pre.truncated) optimizations.push(`long-input-truncate(${pre.originalLength}->${pre.finalLength})`);
  if (pre.finalLength < pre.originalLength && !pre.fillerStripped && !pre.jsonToCsv && !pre.truncated) {
    optimizations.push("whitespace-collapse");
  }
  logger.debug({
    op: "preprocessor",
    before: newMessage.slice(0, 200),
    after: processedMessage.slice(0, 200),
    originalLength: pre.originalLength,
    finalLength: pre.finalLength,
    saved: pre.originalLength - pre.finalLength,
  }, "preprocess complete");

  // 2. Sensitive data redaction (server-side; client-side gate also planned)
  let redactedItems: string[] = [];
  if (enableRedaction) {
    const r = redactSensitiveData(processedMessage);
    processedMessage = r.redacted;
    redactedItems = r.items;
  }

  // 2b. Speculative templating: short-circuit common queries with zero LLM tokens
  if (messages.length === 0) {
    const tpl = tryTemplate(processedMessage, language === "ar" ? "ar" : "en");
    if (tpl) {
      optimizations.push(`template:${tpl.templateId}`);
      const inTok = await countTokens(processedMessage);
      const outTok = await countTokens(tpl.response);
      return {
        response: tpl.response,
        routedTo: "template",
        routingReason: `Speculative template match (${tpl.templateId}) — zero LLM tokens spent`,
        originalTokens: inTok,
        compressedTokens: 0,
        responseTokens: outTok,
        compressionRatio: 0,
        estimatedCostSaved: estimateCost(inTok + outTok, "gpt-4o"),
        speedupFactor: 100,
        redactedItems,
        cacheHit: false,
        optimizations,
        templateHit: true,
        compressionLevel: 1,
        budgetUtilizationPct: globalBudget.snapshot().utilizationPct,
      };
    }
  }

  // 2c. LLMLingua-style information-density pruning (target 25% reduction)
  if (processedMessage.length >= 80) {
    const dense = pruneByInformationDensity(processedMessage, 0.25);
    if (dense.reductionPct > 0.05) {
      processedMessage = dense.text;
      optimizations.push(`density-prune(${(dense.reductionPct * 100).toFixed(0)}%)`);
    }
  }

  // 3. Semantic cache lookup — exact match first, then vector similarity (cosine ≥ threshold).
  // Only for stateless single-turn queries.
  if (messages.length === 0) {
    const hit = cacheGetSimilar(model, language, processedMessage);
    if (hit) {
      const isExact = hit.similarity >= 0.999;
      optimizations.push(isExact ? "cache-hit" : `vector-cache-hit(${hit.similarity.toFixed(3)})`);
      const inTok = await countTokens(processedMessage);
      const outTok = await countTokens(hit.response);
      return {
        response: hit.response,
        routedTo: hit.routedTo,
        routingReason: `Served from semantic cache (${hit.routedTo}) — 100% tokens saved`,
        originalTokens: inTok,
        compressedTokens: 0,
        responseTokens: outTok,
        compressionRatio: 0,
        estimatedCostSaved: estimateCost(inTok + outTok, "gpt-4o"),
        speedupFactor: 50,
        redactedItems,
        cacheHit: true,
        optimizations,
      };
    }
  }

  const allMessages: Message[] = [...messages, { role: "user", content: processedMessage }];

  // 4. TF-IDF context pruning — drop irrelevant older turns
  let messagesToSend = allMessages;
  if (allMessages.length > 3) {
    const pruned = pruneByRelevance(allMessages.slice(0, -1), processedMessage);
    if (pruned.pruned > 0) {
      optimizations.push(`tfidf-prune(-${pruned.pruned})`);
      messagesToSend = [...pruned.kept, { role: "user", content: processedMessage }];
    }
  }

  let originalTokens = await countMessagesTokens(allMessages);
  let compressedTokens = await countMessagesTokens(messagesToSend);
  let compressionRatio = originalTokens > 0 ? compressedTokens / originalTokens : 1;

  // 5. Recursive summarization for long histories
  if (enableCompression && messagesToSend.length > CHUNK_SIZE) {
    try {
      const compressed = await compressMessages(messagesToSend.slice(0, -1), false);
      messagesToSend = [...compressed.compressedMessages, { role: "user", content: processedMessage }];
      const newCompressedTokens = await countMessagesTokens(messagesToSend);
      compressedTokens = newCompressedTokens;
      compressionRatio = originalTokens > 0 ? compressedTokens / originalTokens : 1;
      optimizations.push("recursive-summary");
    } catch (err) {
      logger.warn({ err }, "Compression failed");
    }
  }

  // Gisted system prompt — compressed key-value syntax (~3-5x smaller)
  const systemPrompt = buildGistedSystemPrompt({
    language: language === "ar" ? "ar" : "en",
    style: "concise",
    format: "md",
  });

  // Apply budget-driven compression level to history before sending
  const budgetSnap = globalBudget.snapshot();
  const level: CompressionLevel = budgetSnap.recommendedLevel;
  if (level > 1 && messagesToSend.length > 1) {
    const trimmed = applyCompressionLevel(level, messagesToSend.slice(0, -1) as Array<{ role: "user" | "assistant" | "system"; content: string }>, processedMessage);
    messagesToSend = [...trimmed.history, messagesToSend[messagesToSend.length - 1]] as Message[];
    optimizations.push(`budget-L${level}`);
    logger.info({ snap: budgetSnap, note: trimmed.note }, "budget-driven compression applied");
  }

  const available = getAvailableModels();

  if (available.length === 0) {
    const fallback = language === "ar"
      ? `هذا رد تجريبي. لتفعيل الذكاء الاصطناعي بشكل كامل، يرجى إضافة OPENAI_API_KEY أو ANTHROPIC_API_KEY أو ضبط OLLAMA_BASE_URL أو VLLM_BASE_URL في الإعدادات.\n\nاستلمت رسالتك: "${processedMessage.slice(0, 200)}"`
      : `This is a demo response. To enable full AI, configure OPENAI_API_KEY, ANTHROPIC_API_KEY, OLLAMA_BASE_URL, or VLLM_BASE_URL.\n\nReceived: "${processedMessage.slice(0, 200)}"`;
    return {
      response: fallback,
      routedTo: "demo",
      routingReason: "No AI providers configured",
      originalTokens,
      compressedTokens,
      responseTokens: estimateTokens(fallback),
      compressionRatio,
      estimatedCostSaved: 0,
      speedupFactor: 1,
      redactedItems,
    };
  }

  if (model === "quantum") {
    const complexity = estimateComplexity(processedMessage);
    const candidates = [...available]
      .sort((a, b) => scoreModelForComplexity(b, complexity) - scoreModelForComplexity(a, complexity))
      .slice(0, Math.min(3, available.length));
    const settled = await Promise.allSettled(
      candidates.map(async c => {
        const start = Date.now();
        const result = await dispatchToProvider(c.provider, c.id, systemPrompt, messagesToSend);
        return { candidate: c, result, latencyMs: Date.now() - start };
      })
    );

    const successful = settled
      .filter((s): s is PromiseFulfilledResult<{ candidate: ModelInfo; result: { text: string; inputTokens: number; outputTokens: number }; latencyMs: number }> => s.status === "fulfilled")
      .map(s => s.value);

    if (successful.length === 0) {
      throw new Error("All quantum candidates failed");
    }

    const scored = successful.map(s => ({
      ...s,
      score: scoreResponse(s.result.text) + s.candidate.qualityScore - (s.latencyMs / 1000),
    }));
    scored.sort((a, b) => b.score - a.score);
    const winner = scored[0];

    const baselineLatency = Math.max(...scored.map(s => s.latencyMs));
    const speedupFactor = Math.max(1, baselineLatency / Math.max(1, winner.latencyMs));
    const tokensSaved = Math.max(0, originalTokens - compressedTokens);

    return {
      response: winner.result.text,
      routedTo: winner.candidate.id,
      routingReason: `Quantum mode: evaluated ${successful.length} models in parallel; ${winner.candidate.displayName} won (score=${winner.score.toFixed(1)}, ${winner.latencyMs}ms)`,
      originalTokens,
      compressedTokens: winner.result.inputTokens,
      responseTokens: winner.result.outputTokens,
      compressionRatio,
      estimatedCostSaved: estimateCost(tokensSaved, winner.candidate.id),
      speedupFactor,
      redactedItems,
      quantumCandidates: scored.map(s => ({ model: s.candidate.id, score: s.score, latencyMs: s.latencyMs })),
    };
  }

  const decision = routeModel(processedMessage, model);

  // 4b. Per-user session budget guard: may throw BudgetExceededError or force
  // a cheaper model when the user's $ budget is running low.
  let routingDecisionModel: ModelInfo = decision.model;
  let budgetNote: string | null = null;
  try {
    const budgetDec = applyBudgetDowngrade(userId, decision.model);
    if (budgetDec.tag) optimizations.push(budgetDec.tag);
    if (budgetDec.downgraded) {
      logger.info(
        { userId, from: decision.model.id, to: budgetDec.model.id, spentUsd: budgetDec.snapshot.spentUsd, util: budgetDec.snapshot.utilizationPct },
        "session-budget: auto-downgrade",
      );
      routingDecisionModel = budgetDec.model;
      budgetNote = budgetDec.note;
    }
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      logger.warn({ userId, snap: err.snapshot }, "session-budget: ceiling reached — request rejected");
      throw err;
    }
    throw err;
  }

  // Build a failover-ordered candidate list: same available models, ranked by
  // score for this prompt's complexity. Circuit breaker + failover loop will
  // skip OPEN providers and try the next healthy one.
  const complexity = estimateComplexity(processedMessage);
  const fallbackPool = [...available].sort(
    (a, b) => scoreModelForComplexity(b, complexity) - scoreModelForComplexity(a, complexity),
  );

  const dispatch = await dispatchWithFailover(routingDecisionModel, fallbackPool, systemPrompt, messagesToSend, optimizations);
  const result = dispatch.result;
  const usedModel = dispatch.usedModel;
  const tokensSaved = Math.max(0, originalTokens - result.inputTokens);
  const compressionSaved = estimateCost(tokensSaved, usedModel.id);
  const openSourceSaved = usedModel.openSource ? estimateCost(result.inputTokens + result.outputTokens, "gpt-4o") : 0;

  // Cache stateless single-turn responses
  if (messages.length === 0 && result.text) {
    cacheSet(model, language, processedMessage, result.text, usedModel.id);
  }

  // Track real consumption against the global budget
  globalBudget.record(result.inputTokens + result.outputTokens);

  // Track per-user session $ spend against the actually-used model's pricing
  let sessionBudgetSnap = null;
  if (userId) {
    const dollars = dollarsForModel(usedModel.id, result.inputTokens + result.outputTokens);
    sessionBudgetSnap = recordSpend(userId, dollars);
  }

  const downgradeSuffix = budgetNote ? ` · ${budgetNote}` : "";
  const failoverSuffix = usedModel.id === routingDecisionModel.id
    ? ""
    : ` → failed over to ${usedModel.displayName} (skipped: ${dispatch.failedModels.join(", ")})`;
  const finalReason = `${decision.reason}${downgradeSuffix}${failoverSuffix}`;

  return {
    response: result.text,
    routedTo: usedModel.id,
    routingReason: finalReason,
    originalTokens,
    compressedTokens: result.inputTokens,
    responseTokens: result.outputTokens,
    compressionRatio,
    estimatedCostSaved: compressionSaved + openSourceSaved,
    speedupFactor: decision.speedupFactor,
    redactedItems,
    cacheHit: false,
    optimizations,
    templateHit: false,
    compressionLevel: level,
    budgetUtilizationPct: globalBudget.snapshot().utilizationPct,
    sessionBudget: sessionBudgetSnap ?? undefined,
  };
}

export { getAllBreakerSnapshots } from "./circuit-breaker";
export { getSessionBudget, resetUser as resetSessionBudget, setUserBudget } from "./session-budget";

export function listModelCapabilities() {
  return MODELS.map(m => ({
    id: m.id,
    provider: m.provider,
    displayName: m.displayName,
    costPer1kTokens: m.costPer1kTokens,
    speedScore: m.speedScore,
    qualityScore: m.qualityScore,
    available: isProviderAvailable(m.provider),
    openSource: m.openSource,
  }));
}
