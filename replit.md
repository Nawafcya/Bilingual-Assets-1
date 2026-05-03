# Bilingual Assets Platform

Full-stack Arabic/English (RTL/LTR) AI platform with RLM (Recursive Language Model) compression engine that reduces AI token costs by chunking and summarizing conversation history.

## Architecture

- **Monorepo**: pnpm workspaces with TypeScript project references
- **Frontend**: `artifacts/bilingual-assets` — React + Vite + wouter + shadcn/ui + Tailwind + Recharts
- **Backend**: `artifacts/api-server` — Express 5 + Drizzle ORM + Postgres
- **API contract**: `lib/api-spec/openapi.yaml` drives orval codegen
- **Generated clients**: `lib/api-client-react` (React Query hooks), `lib/api-zod` (validators)
- **Database**: `lib/db` with Drizzle schemas for users, chat, assets, usage

## Key features

- JWT auth (bcrypt, 30-day tokens) with org registration
- RLM compression: chunks of 10 messages, summarizes older via gpt-4o-mini, keeps last 10 verbatim
- Sensitive data redaction: regex for emails, Saudi phones, IDs, IBANs, card numbers
- Multi-model routing: OpenAI (gpt-4o, gpt-4o-mini) + Anthropic (claude-haiku-4-5, claude-sonnet-4-5)
- Asset library CRUD with bilingual metadata
- Usage dashboard with daily token/cost aggregation
- Full RTL/LTR via LanguageContext, Cairo (Arabic) / Outfit (English) fonts
- Dark mode + language toggle in navbar

## Required env

- `DATABASE_URL` — provisioned Postgres
- `JWT_SECRET` — required, server fails loudly without it
- `OPENAI_API_KEY` — optional; falls back to demo response if missing
- `ANTHROPIC_API_KEY` — optional; falls back to demo response if missing

## Running

Workflows are configured per artifact. The frontend reads JWT from `localStorage` key `ba_token`.
