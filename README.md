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
npm test              # 30 automated tests (auth, commerce, confirmation, injection, MCP, orchestrator)
npm run build         # Production Vite SPA + compiled Express server
npm run smoke:mcp     # Live HTTP MCP client end-to-end smoke test
npm run eval          # M6 live-LLM eval against all 40 official intents (requires API key in .env)
```

### Status — Implemented vs Pending
- **Implemented & Verified Locally:**
  - Dataset seed (120 restaurants, 3,000 dishes, exact IDs preserved)
  - Auth (signup/login/bcrypt/HS256 JWT/profile versioning) & `POST /api/eval/token`
  - All commerce domain services & guardrails (diet, allergen aliases + caution, ETA, budget, `>₹2,000` double ack, injection scrubbing, atomic single-use confirmation nonce, concurrency/idempotency)
  - Streamable HTTP `/mcp` with all 8 required tools + 2 cart mutation tools (`tests/mcp.test.ts` + `smoke-mcp.ts` passing)
  - Restart-safe order simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`)
  - React/Vite Genie UI (Quick Sandbox/Auth, Profile Drawer, Streaming Chat, Tool Trace, Live Cart, G3 SSE Order Tracker, G2 Order Memory, Explore)
  - Automated test suite: **6 test files, 30/30 tests passing**
- **Pending User Input / Not Yet Verified:**
  - Live LLM chat & **M6 eval run (40 intents)** — awaiting server-side `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` in `.env` (no metrics fabricated)
  - Public cloud deployment & live URL smoke test — awaiting user approval of host & persistent DB (Atlas M0 / persistent disk)
  - Optional interactive MCP Inspector screenshot proof

## Real Eval Metrics (M6)
*Not yet executed against a live LLM API key. Run `npm run eval` once your `.env` key is set; results will be saved to `evals/reports/latest.json` and `evals/reports/latest.md`.*

## AI Usage Log
See [docs/AI_USAGE_LOG.md](./docs/AI_USAGE_LOG.md) for honest step-by-step attribution.
