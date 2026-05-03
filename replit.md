# Bilingual Assets Platform

Full-stack Arabic/English platform with intelligent multi-model AI routing, RLM compression, and asset management.

## Architecture
- **Frontend** (`artifacts/bilingual-assets`): React + Vite + Tailwind, RTL/LTR LanguageContext, Cairo/Outfit fonts.
- **Backend** (`artifacts/api-server`): Express + Drizzle ORM + PostgreSQL.
- **Shared** (`lib/`): OpenAPI spec → Orval-generated React Query client + Zod validators.

## Key Modules
- `artifacts/api-server/src/lib/router.ts` — Intelligent model router. Scores models by cost, speed, quality, complexity. Open-source models get a bonus.
- `artifacts/api-server/src/lib/rlm.ts` — RLM compression engine, sensitive-data redaction, multi-provider dispatch (OpenAI, Anthropic, Ollama, vLLM), quantum parallel mode.
- `artifacts/api-server/src/routes/chat.ts` — `/chat/send`, `/chat/compress`, `/routing/models`, `/chat/sessions`.

## Routing Modes
- **auto** — Picks the best model for the prompt (default).
- **quantum** — Runs top 3 models in parallel, scores responses, returns the winner; reports `quantumCandidates` and `speedupFactor`.
- Explicit: `gpt-4o`, `gpt-4o-mini`, `claude-sonnet`, `claude-haiku`, `ollama`, `vllm`.

## Required Env Vars
- `JWT_SECRET` (required)
- `DATABASE_URL` (provided by platform)
- Optional providers: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OLLAMA_BASE_URL` (+ `OLLAMA_MODEL`), `VLLM_BASE_URL` (+ `VLLM_MODEL`, `VLLM_API_KEY`).

If no providers are configured, `/chat/send` returns a demo response so the UI works without keys.
