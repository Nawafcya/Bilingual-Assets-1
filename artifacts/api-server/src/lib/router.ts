export interface ModelInfo {
  id: string;
  provider: "openai" | "anthropic" | "ollama" | "vllm";
  displayName: string;
  costPer1kTokens: number;
  speedScore: number;
  qualityScore: number;
  openSource: boolean;
}

export const MODELS: ModelInfo[] = [
  { id: "gpt-4o", provider: "openai", displayName: "GPT-4o", costPer1kTokens: 0.0025, speedScore: 6, qualityScore: 10, openSource: false },
  { id: "gpt-4o-mini", provider: "openai", displayName: "GPT-4o Mini", costPer1kTokens: 0.00015, speedScore: 9, qualityScore: 7, openSource: false },
  { id: "claude-sonnet", provider: "anthropic", displayName: "Claude Sonnet 4.5", costPer1kTokens: 0.003, speedScore: 6, qualityScore: 10, openSource: false },
  { id: "claude-haiku", provider: "anthropic", displayName: "Claude Haiku 4.5", costPer1kTokens: 0.00025, speedScore: 10, qualityScore: 7, openSource: false },
  { id: "ollama", provider: "ollama", displayName: "Ollama (local)", costPer1kTokens: 0, speedScore: 8, qualityScore: 6, openSource: true },
  { id: "vllm", provider: "vllm", displayName: "vLLM (self-hosted)", costPer1kTokens: 0, speedScore: 9, qualityScore: 7, openSource: true },
];

export function isProviderAvailable(provider: ModelInfo["provider"]): boolean {
  switch (provider) {
    case "openai": return !!process.env.OPENAI_API_KEY;
    case "anthropic": return !!process.env.ANTHROPIC_API_KEY;
    case "ollama": return !!process.env.OLLAMA_BASE_URL;
    case "vllm": return !!process.env.VLLM_BASE_URL;
  }
}

export function getAvailableModels(): ModelInfo[] {
  return MODELS.filter(m => isProviderAvailable(m.provider));
}

export function estimateComplexity(text: string): "simple" | "medium" | "complex" {
  const words = text.split(/\s+/).length;
  const hasCode = /```|\bfunction\b|\bclass\b|\bdef\b|=>|\{|\}/.test(text);
  const hasReasoning = /\b(why|how|explain|analyze|compare|reason|because)\b/i.test(text);
  if (words > 200 || hasCode || hasReasoning) return "complex";
  if (words > 50) return "medium";
  return "simple";
}

/**
 * Score a model based on the routing strategy.
 * Higher score wins. Open-source models get a bonus for the "10x cheaper" goal.
 */
function scoreModel(m: ModelInfo, complexity: "simple" | "medium" | "complex"): number {
  const costScore = m.costPer1kTokens === 0 ? 10 : Math.max(1, 10 - m.costPer1kTokens * 2000);
  const qualityWeight = complexity === "complex" ? 3 : complexity === "medium" ? 2 : 1;
  const speedWeight = complexity === "simple" ? 3 : 2;
  const costWeight = 2;
  return (
    m.qualityScore * qualityWeight +
    m.speedScore * speedWeight +
    costScore * costWeight +
    (m.openSource ? 5 : 0)
  );
}

export interface RouteDecision {
  model: ModelInfo;
  reason: string;
  speedupFactor: number;
}

export function routeModel(prompt: string, preferredModel?: string): RouteDecision {
  const available = getAvailableModels();
  if (available.length === 0) {
    return {
      model: MODELS[1],
      reason: "No providers configured — using fallback",
      speedupFactor: 1,
    };
  }

  if (preferredModel && preferredModel !== "auto" && preferredModel !== "quantum") {
    const explicit = available.find(m => m.id === preferredModel);
    if (explicit) {
      return { model: explicit, reason: `Explicit selection: ${explicit.displayName}`, speedupFactor: 1 };
    }
  }

  const complexity = estimateComplexity(prompt);
  const scored = available
    .map(m => ({ m, score: scoreModel(m, complexity) }))
    .sort((a, b) => b.score - a.score);

  const winner = scored[0].m;
  const baseline = MODELS.find(m => m.id === "gpt-4o") ?? MODELS[0];
  const speedupFactor = Math.max(1, winner.speedScore / Math.max(1, baseline.speedScore));

  const reason = winner.openSource
    ? `Auto-routed to ${winner.displayName} (open-source, complexity=${complexity}) — saving 100% of API cost`
    : `Auto-routed to ${winner.displayName} (complexity=${complexity}, speed=${winner.speedScore}/10, quality=${winner.qualityScore}/10)`;

  return { model: winner, reason, speedupFactor };
}
