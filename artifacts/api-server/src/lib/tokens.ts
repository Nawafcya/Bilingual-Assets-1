import { config } from "./config";

let encoder: { encode: (s: string) => Uint32Array } | null = null;
let triedLoad = false;

async function getEncoder() {
  if (!config.enableTiktoken) return null;
  if (encoder || triedLoad) return encoder;
  triedLoad = true;
  try {
    const mod = await import("tiktoken");
    encoder = mod.encoding_for_model("gpt-4o" as Parameters<typeof mod.encoding_for_model>[0]);
  } catch {
    encoder = null;
  }
  return encoder;
}

export async function countTokens(text: string): Promise<number> {
  const enc = await getEncoder();
  if (enc) {
    try {
      return enc.encode(text).length;
    } catch {
      // fall through
    }
  }
  return Math.ceil(text.length / 4);
}

export async function countMessagesTokens(messages: Array<{ content: string }>): Promise<number> {
  let total = 0;
  for (const m of messages) total += await countTokens(m.content);
  return total + messages.length * 4;
}
