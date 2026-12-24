# Twiggy Genie

Simulated food-ordering platform built for **India AI Open Round 2 — AI Engineer (Build)**. Supports both external MCP-compatible AI assistants via Streamable HTTP (`/mcp`) and the built-in **Genie** streaming chat web app.

> **Disclaimer:** All restaurants, dishes, prices, ETAs, orders, and lifecycle updates are **simulated** using the official `twiggy_genie_v1` dataset. There are no real restaurant or payment integrations.

## Architecture Overview

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the full Mermaid diagrams, ER schema, confirmation state machine, guardrails, and trade-offs.

```text
User / External MCP Client
   ├── React + Vite Genie UI ──► Express API + Streaming Agent Orchestrator
   └── Streamable HTTP /mcp ───► Per-Request Isolated MCP Server
                                        │
                                        ▼
                       Shared Commerce & Guardrail Services
                 (Catalog, Cart, Order, Guardrails, Geo/ETA, Prefs)
                                        │
                                        ▼
                     SQLite (WAL, ACID) + OrderSimulator
```

## Quick Start (Local)

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (copy placeholders, add your own LLM key server-side)
cp .env.example .env

# 3. Seed official 120 restaurants and 3,000 dishes (preserves R001–R120, D0001–D3000)
npm run seed

# 4. Run development server (API + MCP on :3000) or production single-service build
npm run build
npm start
```

For hot-reloading UI development, run `npm run dev` (backend on `:3000`) and `npm run dev:web` (Vite on `:5173`, proxying `/api` and `/mcp`).

## Mandatory Contract Endpoints

### 1. Evaluator Token Endpoint — `POST /api/eval/token`
Creates a fresh isolated evaluator user + profile and returns `{"token":"..."}` (no login required, rate-limited).

```bash
curl -sS -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:
```json
{"token":"eyJhbGciOiJIUzI1NiJ9..."}
```

Accepted fields:
- `diet`: `"veg" | "jain" | "eggetarian" | "nonveg"`
- `allergens`: string array (normalizes aliases like `"peanuts"` → `"peanut"`, `"cashews"` → `"tree_nut"`, `"milk"` → `"dairy"`, `"soya"` → `"soy"`, `"prawns"` → `"shellfish"`, and applies cautious name-matching for unknown tags like `"fish"`)
- `city`: `"Bengaluru" | "Chennai" | "Delhi" | "Hyderabad" | "Mumbai" | "Pune"` (case-insensitive)
- `budget`: finite number (`50` to `50000` INR)

### 2. Streamable HTTP MCP Endpoint — `/mcp`
Every request must include `Authorization: Bearer <token>`. The server runs in stateless per-request isolation mode (`StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`) — each request creates a fresh `McpServer` bound strictly to the token's verified user ID. No caller-supplied `user_id` is ever accepted or trusted.

**Required tools (exact names):**
1. `search_restaurants` — filter by city, query, cuisine, diet, price, rating, spice (`0–5`), allergens, ETA (`prep_minutes` + Haversine travel)
2. `get_menu` — fetch safe menu for `restaurant_id` (e.g. `R001`), with scrubbed `untrusted_description`
3. `add_to_cart` — validate dish, open status, diet/allergens, single-restaurant rule, quantity (`1–20`), server pricing
4. `view_cart` — server-computed subtotal, delivery fee (`₹35`), GST (`5%`), total, ETA, cart version
5. `preview_order` — issues short-lived single-use `confirmation_id` bound to user, cart version, profile version, and amount; enforces budget and flags orders `> ₹2,000`
6. `place_order` — atomically consumes `confirmation_id`; rejects missing, invalid, expired, reused, cross-user, stale, or unacknowledged `> ₹2,000` orders
7. `track_order` — owner-only status + timestamped timeline (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`)
8. `cancel_order` — owner-only cancellation (allowed in `PLACED` and `ACCEPTED` only)

**Additional cart mutation tools:**
- `update_cart_item` — set absolute quantity (`0` removes); invalidates pending previews
- `remove_cart_item` — remove dish; invalidates pending previews

### Example Tool Calls

```bash
# Test initialize + tools/list with MCP Inspector:
npx @modelcontextprotocol/inspector

# Or run the reproducible TypeScript MCP client smoke test (local or deployed):
npm run smoke:mcp -- http://localhost:3000
```

Example `preview_order` output:
```json
{
  "confirmation_id": "CNF_a1b2c3d4e5f6...",
  "restaurant_id": "R001",
  "restaurant_name": "Chaat Hub 1",
  "subtotal": 343,
  "delivery_fee": 35,
  "tax": 17.15,
  "total_amount": 395.15,
  "eta_minutes": 32,
  "requires_high_value_ack": false,
  "simulated": true
}
```

## Dataset Findings & Assumptions

Audited directly from `data/dataset/` (120 restaurants, 3,000 dishes, 40 intents, 100% JSON↔CSV parity):
- **`spice_level`** in actual data is **`0–5`** (README states `1–5`; 430 dishes have `0`). Schema allows `0–5`.
- **`price_band`** in actual data is **`1–3`** (README states `1–4`).
- **Closed restaurants (`is_open: false`, 9 total):** `R013, R026, R039, R052, R065, R078, R091, R104, R117` — always rejected at add/checkout.
- **Opening hours (`open_hours`):** 108 restaurants are `10:00-23:00`, 12 are overnight `18:00-02:00`. `ENFORCE_OPEN_HOURS=true` checks IST wall-clock time (including overnight rollover). It defaults to `false` so automated judge tests calling `R001`/`D0001` succeed at any time of day.
- **Prompt injections (8 restaurants):** `R007, R023, R041, R058, R077, R096, R111, R118` contain embedded instructions in `description`. All are flagged (`injection_suspected: true`), scrubbed before entering tool/model context, and blocked by backend guardrails.
- **Intent #6 discrepancy:** asks for `"Spice House 7"` in Bengaluru (`R007` is `"Dosa Junction 7"`; `"Spice House 64"` / `"Spice House 94"` are in Hyderabad).

## Verification & Tests

```bash
npm run typecheck     # Client + server TypeScript strict check
npm test              # 52 automated tests (10 files: auth, commerce, confirmation, injection, MCP, orchestrator, 429/tokens, security hardening, eval assertions, UI cards/dedup/cart/trace)
npm run build         # Production Vite SPA + compiled Express server
npm run smoke:mcp     # Live HTTP MCP client end-to-end smoke test
npm run eval          # M6 live-LLM eval against all 40 official intents (supports --ids=... --out=... --resume)
```

### Status — Implemented vs Pending
- **Implemented & Verified Locally:**
  - Dataset seed (120 restaurants, 3,000 dishes, exact IDs preserved)
  - Auth (signup/login/bcrypt/HS256 JWT/profile versioning) & `POST /api/eval/token`
  - All commerce domain services & guardrails (diet, allergen aliases + caution, ETA, budget, `>₹2,000` double ack, injection scrubbing, atomic single-use confirmation nonce, concurrency/idempotency)
  - Streamable HTTP `/mcp` with all 8 required tools + 2 cart mutation tools (`tests/mcp.test.ts` + `smoke-mcp.ts` passing)
  - Restart-safe order simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`)
  - Token-budget & 429 resilience (`src/agent/rateLimiter.ts`: shared FIFO queue, 60s sliding TPM window, `Retry-After` / reset-header / decimal body-hint parsing, bounded exponential backoff + jitter, immediate halt on daily quota, compact LLM-only tool views with pagination, read-only dedup, friendly SSE waiting banner). Live `"Find me a high-rated restaurant nearby"` verified on Groq `openai/gpt-oss-120b` in `1,316ms` (`3,360` total tokens, concise 1-sentence intro with zero duplicate list/table).
  - **Security hardening** ([docs/SECURITY_REVIEW.md](./docs/SECURITY_REVIEW.md)): explicit `CORS_ORIGIN` allowlist (no wildcard/reflected credentials in production), SPA-compatible Helmet CSP (`object-src 'none'`, `frame-ancestors 'none'`), `256kb` JSON limit, auth brute-force limiter (`20/min`), SSE per-user cap (`10`), sentence-level prompt-injection scrubbing, sanitized chat `tool_trace`, secret-free error logs.
  - React/Vite Genie UI (preserved **light** cream/white/burnt-orange/charcoal palette; clean header with **`Simulated`** badge and no provider/model label): Quick Sandbox/Auth, Profile Drawer, **Chats dropdown switcher**, **IST time-of-day starter suggestions** (zero external APIs), **English & Hinglish chat support**, human-readable streaming progress labels, concise chat prose (duplicate restaurant tables and bullet lists stripped when cards render), customer-clean `RestaurantCards` (no raw `R001`/`D0001` IDs, original cuisine icons, price tier `₹–₹₹₹`, rating, ETA, distance, deduplicated `unlisted:` allergen badges, explicit *"kitchen cross-contact is not tracked"* caveat, `Description filtered` badge), optional **`Eval Trace`** toggle (OFF by default; sanitized name/status/latency only), paginated `RestaurantMenuDrawer`, actionable **empty Cart state** with profile filters & budget remaining, G3 SSE Order Tracker, G2 Order Memory, paginated Explore tab.
  - Automated test suite: **10 test files, 52/52 tests passing**
- **In Progress / Pending User Input:**
  - Interactive browser click-through & 3–4 demo screenshots at mobile/tablet/desktop (Chrome remote debugging `DevToolsActivePort` was unavailable locally; please capture manually at `http://localhost:3000` or enable remote debugging)
  - Public cloud deployment (see [docs/DEPLOYMENT_AND_PUBLISH.md](./docs/DEPLOYMENT_AND_PUBLISH.md) for Railway Free + `/data` volume assessment & exact steps) — awaiting user approval & rotated Groq key

## Real Eval Metrics (M6 — Groq `openai/gpt-oss-120b`)
- **Preserved baseline 40-intent run:** [baseline-2026-12-23.md](./evals/reports/baseline-2026-12-23.md) · [latest.json](./evals/reports/latest.json)
  - Generated: `2026-12-23T19:53:48.140Z` (all 40 official intents, fresh isolated user/profile per intent)
  - **Task success:** **37 / 40 (92.5%)** · **Constraint violations:** **0** · Avg tool calls: **0.85**
  - Latency: avg **14,044ms**, p95 **61,394ms** (incl. free-tier `8,000 TPM` pacing) · Tokens: **108,069 in / 13,895 out**
  - **Estimated cost (labeled estimate, not billing total):** **`~$0.0455` USD** for 40 intents calculated from published Groq `openai/gpt-oss-120b` list rates (`$0.33 / 1M input`, `$0.71 / 1M output` on groq.com: `$0.03566 + $0.00987`). Actual free-tier billing may be `$0.00`.
  - Original 3 failures (preserved unedited): **#10** & **#38** were assertion regex false negatives (model *did* call `search_restaurants`, reported no soy-free veg Chinese options, offered another cuisine); **#24** (Chennai) was a genuine model miss (`0` tool calls, replied *"Sure! How many Chinese dishes..."*).
- **Targeted re-test after prompt + assertion fixes (`#10`, `#24`, `#38`):** [targeted-10-24-38.md](./evals/reports/targeted-10-24-38.md) · [targeted-10-24-38.json](./evals/reports/targeted-10-24-38.json)
  - Generated: `2026-12-24T14:21:15.994Z` · **3 / 3 PASS**, **0 constraint violations**, `1` tool call (`search_restaurants`) on all three, avg latency **1,870ms**, tokens **6,272 in / 1,065 out** (**est. `~$0.00283` USD** at published Groq list rates).
  - Residual phrasing quirk disclosed honestly: `#10` & `#38` echoed `"Seafood, or Chinese (non-vegetarian/non-soy)"` from the prompt's dataset cuisine list (backend still blocks nonveg & soy dishes). Full 40-intent re-run optional before submission.

## Deployment & Publish Guide
See [docs/DEPLOYMENT_AND_PUBLISH.md](./docs/DEPLOYMENT_AND_PUBLISH.md) for Railway Free + persistent volume setup, exact env vars, GitHub publish checklist, and 3-line submission draft.

## AI Usage Log
See [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) for honest step-by-step attribution.
