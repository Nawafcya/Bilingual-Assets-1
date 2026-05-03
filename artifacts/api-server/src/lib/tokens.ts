import { config } from "./config";

type Encoder = { encode: (s: string) => Uint32Array };
let encoder: Encoder | null = null;
let triedLoad = false;
let loadPromise: Promise<Encoder | null> | null = null;

async function getEncoder(): Promise<Encoder | null> {
  if (!config.enableTiktoken) return null;
  if (encoder || triedLoad) return encoder;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    triedLoad = true;
    try {
      const mod = await import("tiktoken");
      encoder = mod.encoding_for_model("gpt-4o" as Parameters<typeof mod.encoding_for_model>[0]) as Encoder;
    } catch {
      encoder = null;
    }
    return encoder;
  })();
  return loadPromise;
}

export async function countTokens(text: string): Promise<number> {
  if (!text) return 0;
  const enc = await getEncoder();
  if (enc) {
    try {
      return enc.encode(text).length;
    } catch {
      // fall through to heuristic
    }
  }
  return Math.ceil(text.length / 4);
}

export async function countMessagesTokens(messages: Array<{ content: string }>): Promise<number> {
  if (messages.length === 0) return 0;
  // Parallelize: O(n) wall-time -> O(1) when encoder is loaded
  const counts = await Promise.all(messages.map(m => countTokens(m.content)));
  let total = 0;
  for (const c of counts) total += c;
  return total + messages.length * 4;
}
