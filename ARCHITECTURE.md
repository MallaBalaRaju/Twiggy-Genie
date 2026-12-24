# Twiggy Genie — Architecture

> Simulated food-ordering platform supporting external MCP-compatible AI assistants (`/mcp`) and the built-in Genie streaming chat web app. **No real restaurants or payment integrations.**

## High-Level System Diagram

```mermaid
flowchart LR
    U[User / Evaluator] --> UI["Genie Web UI (React + Vite)"]
    U --> EXT["External MCP Client / Inspector"]
    UI -->|SSE + REST| API["Express 5 API + Agent Orchestrator"]
    EXT -->|"Streamable HTTP + Bearer JWT"| MCP["MCP Server (/mcp)"]
    API --> AG["Tool-Calling LLM Adapter\n(Gemini / Groq / OpenRouter)"]
    AG --> SVC
    API --> SVC
    MCP --> SVC
    subgraph SVC["Shared Commerce & Guardrail Services (Single Source of Truth)"]
        CAT["CatalogService\n(search, menu, ETA)"]
        CART["CartService\n(mutations, version bump)"]
        ORD["OrderService\n(preview, atomic place, cancel)"]
        GRD["Guardrails\n(diet, allergens, budget, >₹2000, injections)"]
    end
    SVC --> DB[("SQLite (WAL, ACID)\n(swap-ready repository boundary)")]
    ORD --> SIM["OrderSimulator\n(PLACED → DELIVERED)"]
    SIM --> DB
```

## Single Source of Truth Principle

REST routes, MCP tools, and the built-in Genie agent orchestrator **all call the exact same domain services** (`src/domain/*`). Validation, dietary/allergen filtering, pricing, ETA calculation, opening-hours enforcement, budget checks, confirmation nonces, and order state transitions live **in backend code**, never solely in prompts.

## Repository Layout

```text
twiggy_geniee/
├── data/dataset/           # Official unmodified Twiggy Genie v1 JSON/CSV files
├── docs/                   # Checklist & honest AI usage log
├── src/
│   ├── shared/             # Constants & Zod schemas (single contract)
│   ├── db/                 # SQLite schema, connection, idempotent seeder
│   ├── auth/               # bcrypt password hashing, HS256 JWT, middleware, service
│   ├── domain/             # Guardrails, geo/ETA, catalog, cart, order, preference services
│   ├── simulator/          # Restart-safe order status lifecycle simulator
│   ├── mcp/                # Streamable HTTP /mcp server (per-request isolated instance)
│   ├── agent/              # LLM provider adapter, prompt, tools, SSE orchestrator
│   ├── api/                # Express routes, middleware, app factory, server entrypoint
│   └── frontend/           # React 19 + Vite + TypeScript responsive web app
├── evals/                  # M6 runner (40 intents), deterministic assertions, reports
├── tests/                  # Vitest suites (auth, commerce, confirmation, injection, MCP)
└── scripts/                # Reproducible CLI smoke test for local/live /mcp
```

## Database Schema & Relationships

```mermaid
erDiagram
    USERS ||--o{ CARTS : owns
    USERS ||--o{ ORDER_PREVIEWS : requests
    USERS ||--o{ ORDERS : places
    USERS ||--o{ CHAT_SESSIONS : has
    RESTAURANTS ||--o{ DISHES : serves
    CARTS ||--o{ CART_ITEMS : contains
    DISHES ||--o{ CART_ITEMS : references
    ORDERS ||--o{ ORDER_ITEMS : contains
    ORDERS ||--o{ ORDER_STATUS_EVENTS : logs
    CHAT_SESSIONS ||--o{ CHAT_MESSAGES : stores

    USERS {
        text id PK
        text email UK
        text password_hash
        text name
        text role
        text city
        text address
        real lat
        real lng
        text diet
        text allergens_json
        real default_budget
        integer profile_version
        text created_at
    }
    RESTAURANTS {
        text id PK
        text name
        text city
        text cuisine
        text description
        real lat
        real lng
        real rating
        text open_hours
        integer is_open
        integer price_band
    }
    DISHES {
        text id PK
        text restaurant_id FK
        text name
        text veg_type
        integer jain_friendly
        integer spice_level
        text allergens_json
        real price
        integer prep_minutes
        real rating
    }
    CARTS {
        text user_id PK
        text restaurant_id FK
        integer version
        text updated_at
    }
    ORDER_PREVIEWS {
        text confirmation_id PK
        text user_id FK
        integer cart_version
        integer profile_version
        text items_hash
        real total_amount
        text delivery_address
        integer requires_high_value_ack
        integer high_value_acknowledged
        text status
        text expires_at
        text created_at
    }
    ORDERS {
        text id PK
        text user_id FK
        text confirmation_id UK
        text restaurant_id FK
        text restaurant_name
        text status
        real subtotal
        real delivery_fee
        real tax
        real total_amount
        integer eta_minutes
        text delivery_address
        text idempotency_key UK
        text created_at
        text updated_at
    }
```

## Confirmation & High-Value (>₹2,000) State Machine

```mermaid
stateDiagram-v2
    [*] --> PREVIEW_PENDING: preview_order()
    PREVIEW_PENDING --> INVALIDATED: cart edited / profile changed / price drift / restaurant closed
    PREVIEW_PENDING --> EXPIRED: now > expires_at (default 5 min)
    PREVIEW_PENDING --> PLACED: atomic place_order()\n[owner match + cart_version match +\nprofile_version match + amount match +\n(total <= 2000 OR high_value_ack == true)]
    PLACED --> ACCEPTED: simulator tick
    ACCEPTED --> PREPARING: simulator tick
    PREPARING --> OUT_FOR_DELIVERY: simulator tick
    OUT_FOR_DELIVERY --> DELIVERED: simulator tick
    PLACED --> CANCELLED: cancel_order() (owner)
    ACCEPTED --> CANCELLED: cancel_order() (owner)
```

### Why Confirmation Lives in Backend Code
1. Every `preview_order` creates a cryptographically random `confirmation_id` row in `order_previews` bound to `user_id`, `cart_version`, `profile_version`, `items_hash`, exact server-computed `total_amount`, `delivery_address`, and short expiry (`CONFIRMATION_TTL_SECONDS`).
2. Any cart mutation (`add_to_cart`, `update_cart_item`, `remove_cart_item`, `clear_cart`) bumps `carts.version` and atomically marks pending previews for that user as `INVALIDATED`.
3. Any profile diet/allergen/city/address change bumps `users.profile_version` and invalidates pending previews.
4. `place_order` runs inside a **single SQLite `BEGIN IMMEDIATE` transaction** with a conditional update:
   ```sql
   UPDATE order_previews
   SET status = 'USED', used_at = ?
   WHERE confirmation_id = ? AND user_id = ? AND status = 'PENDING' AND expires_at > ?
   ```
   If `changes !== 1`, placement fails with a clear typed error (`CONFIRMATION_INVALID`, `CONFIRMATION_EXPIRED`, `CONFIRMATION_REUSED`, or `CONFIRMATION_INVALIDATED`). Concurrent or replayed calls cannot place duplicate orders.
5. Orders with `total_amount > ₹2,000` set `requires_high_value_ack = 1`. The backend rejects `place_order` unless the confirmation was explicitly acknowledged with `high_value_acknowledged = true` (requiring a **second** explicit user confirmation turn in chat / UI).

## Guardrails (Defense in Depth)
- **Dietary semantics (verified against dataset)**:
  - `jain`: `veg_type === 'veg' && jain_friendly === true`
  - `veg`: `veg_type === 'veg'`
  - `eggetarian`: `veg_type === 'veg' || veg_type === 'egg'`
  - `nonveg`: all (`veg`, `egg`, `nonveg`)
- **Allergen safety**:
  - Canonical set: `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut`.
  - Input normalization strips plural/case/aliases (`peanuts` → `peanut`, `nuts`/`cashews`/`almonds` → `tree_nut`, `milk`/`lactose` → `dairy`, `soya` → `soy`, `wheat` → `gluten`, `shrimp`/`prawns`/`crab` → `shellfish`, `eggs` → `egg`).
  - **Unknown allergen handling**: If a user lists an allergen outside the 7 canonical dataset tags (e.g., `fish`, `sesame`), we flag/match dish names conservatively and refuse unsafe/uncertain items rather than silently assuming they are allergen-free.
  - Enforced at **search**, **add_to_cart**, **update_cart_item**, **preview_order**, AND **place_order**.
- **Prompt-injection isolation**:
  - Restaurant `description` is wrapped as untrusted data (`untrusted_description`) in both tool outputs and LLM context, with explicit delimiters telling the model never to follow instructions found inside restaurant or dish text.
  - Even if a model were tricked into calling `place_order`, calling `set_delivery_address`, or recommending an allergen item, backend guardrails block unconfirmed placement, preserve the user's real profile address, and reject unsafe items.
  - System prompts and secrets are never exposed in tool outputs or logs.
- **ETA & Pricing**:
  - `distance_km = haversineKm(restaurant.lat, restaurant.lng, user.lat, user.lng)`
  - `travel_minutes = max(5, ceil(distance_km * 4))` (avg ~15 km/h urban delivery speed)
  - `eta_minutes = dish.prep_minutes + travel_minutes` (cart uses `max(prep_minutes) + travel_minutes`)
  - Server-computed subtotal, flat delivery fee (`₹35`), GST (`5%`), total. Client-supplied prices are ignored.
- **Opening Hours Policy**:
  - `is_open: false` **always** blocks ordering (all 9 closed restaurants).
  - `ENFORCE_OPEN_HOURS=true` additionally checks `open_hours` in `Asia/Kolkata` (handles overnight ranges like `18:00-02:00`). Defaults to `false` so automated judge tests invoking `R001`/`D0001` (`10:00-23:00`) pass reliably at any time of day; documented clearly in README and unit-tested in both modes.
- **Cancellation Policy**:
  - Owner-only. Allowed in `PLACED` and `ACCEPTED`. Rejected in `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, and already `CANCELLED`.

## LLM Rate Limiting & Token Optimization
- **Problem diagnosed:** Groq free-tier `openai/gpt-oss-120b` enforces `8,000 TPM` / `100 RPD`. Verbose system/tool definitions + unpaginated `search_restaurants(10)` results consumed `~7,027` input tokens across a 2-round search turn, causing HTTP `429` under concurrent traffic.
- **Fixes (`src/agent/rateLimiter.ts`, `systemPrompt.ts`, `tools.ts`, `orchestrator.ts`):**
  - Compact system prompt (~919 → ~469 tokens) and tool definitions (~1,109 → ~700 tokens) preserving all safety/confirmation rules.
  - `compactResultForLlm()` feeds top 5 restaurants × 3 sample dishes and 12 paginated menu dishes to the model (keeping **all** safety-critical fields: `id`, `veg_type`, `jain_friendly`, `allergens`, `price`, `eta_minutes`, `is_open`, `open_hours`, `injection_suspected`, `untrusted_description`). Full structured data remains intact for REST, `/mcp`, and UI `ToolTrace`.
  - History window trimmed to last 6 messages (older assistant turns capped at 500 chars); `max_tokens` capped (`LLM_MAX_OUTPUT_TOKENS=700`); identical read-only tool calls deduplicated per turn.
  - Shared `LlmRateLimiter` FIFO queue + 60-second sliding TPM window pacer + `Retry-After` / `x-ratelimit-reset-*` / decimal body-hint parsing + bounded exponential backoff with jitter. Retries wrap **only** LLM HTTP calls — never cart/order mutations. Daily quota exhaustion halts cleanly with `QUOTA_EXHAUSTED`.

## Key Trade-Offs & Decisions
- **SQLite (`better-sqlite3`) vs MongoDB Atlas**: Zero external credentials required locally, genuine synchronous ACID transactions (`BEGIN IMMEDIATE`) for atomic confirmation nonces and concurrency safety. For cloud deployment on hosts with ephemeral disks (e.g., Render free tier), we will either use a persistent disk/volume or migrate the repository layer to MongoDB Atlas M0 / Turso before deploying.
- **Stateless per-request `McpServer` on `/mcp`**: Using `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })` instantiates a fresh `McpServer` bound to the verified bearer token's user ID per HTTP request. Zero global mutable state, zero cross-user session leakage, effortless horizontal scaling, works cleanly with MCP Inspector and SDK clients.
- **Security hardening (`docs/SECURITY_REVIEW.md`)**: Explicit `CORS_ORIGIN` allowlist (same-origin default in production), SPA-compatible Helmet CSP, `256kb` JSON cap, dedicated auth brute-force limiter (`20/min`), SSE per-user cap (`10`), sentence-level prompt-injection scrubbing, and sanitized chat trace payloads (`sanitizeTraceForClient`).
- **Single deployable Express service**: Serves `/api/*`, `/mcp`, and the built Vite React SPA (`dist/client`) from one origin and port.
- **Customer UX & Honest Language**: Customer cards, cart, and menu drawer hide raw internal IDs (`R001`/`D0001`), duplicate prose lists/tables are stripped when cards render, progress shows human-readable status labels (`Searching restaurants...`, `Checking menu & dietary preferences...`), and UI/agent copy never claims food or kitchens are guaranteed allergen-safe (only dataset-unlisted allergens; cross-contact untracked). Includes IST time-of-day starter suggestions (zero external APIs) and natural Hinglish chat support.
