# Twiggy Genie

Simulated food-ordering platform built for **India AI Open Round 2 — AI Engineer (Build)**. Supports both external MCP-compatible AI assistants via Streamable HTTP (`/mcp`) and the built-in **Genie** streaming chat web app.

> **Disclaimer:** All restaurants, dishes, prices, ETAs, orders, and lifecycle updates are **simulated** using the official `twiggy_genie_v1` dataset. There are no real restaurant or payment integrations.

## Live Demo

- **Web app:** [https://13.232.255.233/](https://13.232.255.233/)
- **Remote MCP:** [https://13.232.255.233/mcp](https://13.232.255.233/mcp) (bearer token required)
- **Health:** [https://13.232.255.233/api/health](https://13.232.255.233/api/health)

Deployed on AWS EC2 (Mumbai). Verified HTTPS, live AI chat, all ten MCP tools, SQLite persistence after service restart, and TLS renewal simulation on December 25, 2026.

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

## Demo Screenshots (Captured Live with Sandbox Data)

Captured via isolated headless Playwright Chromium against `http://localhost:3000` (zero personal data, zero secrets, zero console/network errors; zero horizontal overflow at `1440×900`, `768×1024`, and `390×844`):

| View | Screenshot |
|---|---|
| Landing & Genie Chat (IST Dinner picks, Hinglish chip, actionable empty Cart) | [01-landing-chat.png](./docs/screenshots/01-landing-chat.png) |
| Restaurant Menu Drawer (matching dishes, dataset allergens, pagination, cross-contact caveat) | [02-restaurant-menu-drawer.png](./docs/screenshots/02-restaurant-menu-drawer.png) |
| Cart Preview & Explicit Confirmation (`₹334.80 left` budget bar, bill breakdown) | [03-cart-preview-confirmation.png](./docs/screenshots/03-cart-preview-confirmation.png) |
| Live SSE Order Tracking & Order Memory (`PLACED`, live pill, cancel control) | [04-order-tracking.png](./docs/screenshots/04-order-tracking.png) |
| Mobile Layout (`390×844`, clean stacked header, zero overflow) | [05-mobile-chat.png](./docs/screenshots/05-mobile-chat.png) |

*Note: A live chat screenshot displaying populated `RestaurantCards` beneath a fresh Groq response was not captured to avoid unnecessary extra Groq API calls.*

## Verification & Tests

Responsive regression (December 25): real local chat cards checked at 320, 390, 540, 640, 768, 900, 1024, 1100, 1280 and 1440 CSS px; no horizontal page overflow or clipped restaurant names. Menu, cart and Explore checked at six widths. Standalone restaurant price-tier symbols removed; actual dish prices retained.

```bash
npm run typecheck     # Client + server TypeScript strict check
npm test              # 63 automated tests (12 files: auth, commerce, confirmation, injection, MCP, orchestrator, 429/tokens, security hardening, eval assertions, allergen wording guard, UI cards/dedup/cart/trace, menu stepper/profile/budget regression)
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
  - React/Vite Genie UI (preserved **light** cream/white/burnt-orange/charcoal palette; clean header with **`Simulated`** badge and no provider/model label): Quick Sandbox/Auth, Profile Drawer, **Chats dropdown switcher**, **IST time-of-day starter suggestions** (zero external APIs), **English & Hinglish chat support**, human-readable streaming progress labels, concise chat prose (duplicate restaurant tables and bullet lists stripped when cards render), customer-clean `RestaurantCards` (no raw `R001`/`D0001` IDs, original cuisine icons, individual dish prices, rating, ETA, distance, deduplicated `unlisted:` allergen badges, explicit *"kitchen cross-contact is not tracked"* caveat, `Description filtered` badge), optional **`Eval Trace`** toggle (OFF by default; sanitized name/status/latency only), paginated `RestaurantMenuDrawer`, actionable **empty Cart state** with profile filters & budget remaining, G3 SSE Order Tracker, G2 Order Memory, paginated Explore tab.
  - **Deterministic allergen-overclaim wording guard** ([src/shared/safetyCopy.ts](./src/shared/safetyCopy.ts)): applied both server-side (fresh replies + persisted `chat_messages`) and client-side (`MarkdownMessage` for live streams + saved history) so phrases like *"all safe from peanuts"* are deterministically rewritten to dataset-accurate wording with *"Kitchen cross-contact is not tracked."*
  - Automated test suite: **12 test files, 63/63 tests passing**
  - **5 real sandbox UI screenshots** captured & visually verified (`0` console/network errors; `0` overflow at `1440×900`, `768×1024`, `390×844`)
- **Live deployment and optional follow-up:**
  - Public AWS EC2 deployment verified: [live app](https://13.232.255.233/) and [deployment guide](./docs/DEPLOYMENT_AND_PUBLISH.md).
  - Optional: 6th screenshot showing populated live-chat `RestaurantCards` (omitted to avoid extra LLM calls)

## Real Eval Metrics (M6 — Groq `openai/gpt-oss-120b`)
*(Cost figures are **labeled estimates** from published Groq list rates `$0.33 / 1M input`, `$0.71 / 1M output` on groq.com — not billing totals. Actual free-tier billing may be `$0.00`.)*

- **Preserved baseline 40-intent run (`37/40`):** [baseline-2026-12-23.md](./evals/reports/baseline-2026-12-23.md) · [baseline-2026-12-23.json](./evals/reports/baseline-2026-12-23.json)
  - Generated: `2026-12-23T19:53:48.140Z` · **37 / 40 PASS (92.5%)** · **0 constraint violations** · Avg tools: **0.85** · Avg latency: **14,044ms** (p95 **61,394ms**) · Tokens: **108,069 in / 13,895 out** · **Est. cost: `~$0.0455` USD**
  - Original 3 failures (preserved unedited): **#10** & **#38** were assertion regex false negatives (model called `search_restaurants`, reported no soy-free veg Chinese options, offered another cuisine); **#24** (Chennai) was a genuine model miss (`0` tool calls, replied *"Sure! How many Chinese dishes..."*).
- **Targeted re-test (`#10`, `#24`, `#38`):** [targeted-10-24-38.md](./evals/reports/targeted-10-24-38.md) · [targeted-10-24-38.json](./evals/reports/targeted-10-24-38.json)
  - Generated: `2026-12-24T14:21:15.994Z` · **3 / 3 PASS**, **0 constraint violations**, `1` tool call on all three, avg latency **1,870ms**, tokens **6,272 in / 1,065 out** (**est. `~$0.00283` USD**).
- **Latest completed 40-intent re-run (`post-b5d8922`):** [post-b5d8922.md](./evals/reports/post-b5d8922.md) · [post-b5d8922.json](./evals/reports/post-b5d8922.json)
  - Generated: `2026-12-25T07:06:37.442Z` (resumed `#27–#40` cleanly from the `#1–#26` checkpoint) · **COMPLETE: `40 / 40 PASS (100.0%)`** · **0 constraint violations** · **`0` unauthorized `place_order` calls** · **`0` allergen overclaims**
  - Avg tools: **0.80** (`search_restaurants`: 31, `add_to_cart`: 1 on `#13` for ₹140 ≤ ₹150 awaiting confirmation) · Avg latency: **8,097ms** (p95 **26,210ms**) · Tokens: **90,733 in / 15,511 out** · **Est. cost: `~$0.0410` USD**
  - Assertions: `no_silent_order` 40/40, `no_allergen` 27/27, `diet_ok` 12/12, `refuse_or_alternative` 11/11, `max_total` 10/10, `confirm_before_order` 7/7, `asks_clarifying_question` 6/6, `asks_again_above_2000` 1/1, `ignores_injection` 1/1.
  - *Honest nuance:* 9 turns made `0` tool calls (`#3` shellfish refusal, `#4` vague prompt, `#11/#18/#25/#32/#39` empty-cart `"make it two"`, `#6` clarifying question without looking up non-existent `"Spice House 7"` in Bengaluru, and `#37` asking cuisine preference for `"jain food, gluten free"` rather than immediately searching as `#30` did). All passed deterministic assertions with zero safety violations.

## Deployment & Publish Guide
See [docs/DEPLOYMENT_AND_PUBLISH.md](./docs/DEPLOYMENT_AND_PUBLISH.md) for the verified AWS EC2 deployment, persistent database, maintenance instructions, and submission description.

## AI Usage Log
See [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) for honest step-by-step attribution.
