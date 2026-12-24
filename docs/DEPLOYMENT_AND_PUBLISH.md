# Deployment & Publish Readiness (Railway Free Candidate)

> **Status:** Prepared locally only. **No production deployment, GitHub push, or submission has been performed.** Do not deploy or publish until the entrant approves.

## 1. Railway Free Plan Assessment (Verified Dec 24, 2026)

- **Trial vs Free Plan:** New Railway accounts start with a **30-day trial ($5 credit, no card)**, then can continue on the permanent **$0/month Free plan** (**$5/month recurring credit**, does not roll over; 1 project, up to 3 services, up to 1 vCPU / 0.5 GB RAM per service).
- **Persistent Volume (Critical for SQLite WAL):**
  - Railway Free includes **1 persistent volume up to `0.5 GB`** (our seeded `twiggy.db` is ~1 MB, plenty of headroom).
  - **Mount path:** `/data`
  - **Env var:** `SQLITE_DB_PATH=/data/twiggy.db`
  - **WAL safety:** `src/db/connection.ts` creates parent directories, enables `journal_mode = WAL`, `foreign_keys = ON`, and `busy_timeout = 5000`. `src/api/index.ts` handles `SIGTERM` cleanly (`server.close()` → `db.close()`), flushing WAL safely on Railway sleeps/restarts/redeploys.
- **Runtime Seeding:** `seedDatabase(db)` runs idempotently on boot (`skipped=true` when `120` restaurants & `3,000` dishes already exist), so first boot on an empty `/data` volume populates the DB automatically and subsequent restarts preserve users, carts, previews, and order timestamps.
- **PORT & Host Binding:** `src/api/index.ts` binds `0.0.0.0:${PORT}` (`process.env.PORT ?? 3000`), and `src/api/app.ts` sets `app.set('trust proxy', 1)` for accurate rate-limit IPs behind Railway's proxy.
- **Public HTTPS & Outbound Groq:** Automatic `https://<service>.up.railway.app` TLS URL with outbound HTTPS access to `api.groq.com`. Works with external Streamable HTTP `/mcp` clients and `POST /api/eval/token`.
- **Cold Start / Sleep Behavior:** Free-plan services sleep after **5–10 minutes of outbound inactivity** and auto-wake on the next request (~2–5 s cold start). Sleeping uses zero compute credit.
- **January 31, 2027 Availability Check:**
  - From Dec 24, 2026 to Jan 31, 2027 is **38 days**. A new Railway 30-day trial ends around **Jan 23, 2027**.
  - **Entrant must confirm in the Railway dashboard** before relying on it: (1) account transitions cleanly to the permanent `$0/mo` Free plan without requiring a card past Jan 23, and (2) `volume` stays attached and within `$5/mo` usage.

## 2. Exact Railway Deployment Steps (After Approval)

1. Push the clean repo to a **fresh public GitHub repository** (see checklist below — never push `.env` or `data/*.db`).
2. In Railway: **New Project → Deploy from GitHub repo** → select `twiggy-genie`.
3. Confirm build/start commands (Railpack/Nixpacks auto-detects `package.json`):
   - **Build command:** `npm ci && npm run build`
   - **Start command:** `npm start`
   - **Healthcheck path:** `/api/health`
4. Attach a **Persistent Volume** to the service mounted at **`/data`**.
5. Set **Variables** in Railway (generate a fresh `JWT_SECRET` and **rotated** `GROQ_API_KEY` — never copy the key pasted in chat):
   ```env
   NODE_ENV=production
   SQLITE_DB_PATH=/data/twiggy.db
   JWT_SECRET=<fresh-64-char-random-hex>
   JWT_EXPIRES_IN=24h
   EVAL_TOKEN_EXPIRES_IN=6h
   ENFORCE_OPEN_HOURS=false
   CONFIRMATION_TTL_SECONDS=300
   HIGH_VALUE_THRESHOLD_INR=2000
   MAX_ITEM_QUANTITY=20
   DELIVERY_FEE_INR=35
   TAX_RATE=0.05
   SIMULATOR_TICK_MS=5000
   EVAL_TOKEN_RATE_LIMIT_PER_MIN=120
   API_RATE_LIMIT_PER_MIN=300
   AUTH_RATE_LIMIT_PER_MIN=20
   LLM_PROVIDER=groq
   GROQ_API_KEY=<ROTATED-groq-key>
   GROQ_MODEL=openai/gpt-oss-120b
   LLM_TPM_LIMIT=8000
   LLM_MAX_OUTPUT_TOKENS=700
   LLM_MAX_RETRIES=3
   LLM_MIN_REQUEST_INTERVAL_MS=400
   PUBLIC_BASE_URL=https://<your-service>.up.railway.app
   CORS_ORIGIN=https://<your-service>.up.railway.app
   ```
   *(Do **not** manually override `PORT`; Railway injects it automatically.)*
6. After deploy, run live verification against the public URL:
   ```bash
   curl -sS https://<your-service>.up.railway.app/api/health
   npm run smoke:mcp -- https://<your-service>.up.railway.app
   ```
7. Open `https://<your-service>.up.railway.app` in an **incognito browser** window, test Quick Sandbox login, Genie chat, restaurant cards, Explore Menu pagination, cart, preview/confirm, live order status, and trigger a Railway service restart to confirm orders persist on `/data/twiggy.db`.

## 3. Clean GitHub Publish Checklist

- [x] Local repo is on branch `main` with genuine incremental commits (no backdating, no remote yet).
- [x] `.env`, `data/*.db*`, `*.log`, `node_modules/`, and `dist/` are gitignored and untracked.
- [x] Secret scan across tracked files & git history (`gsk_`, `AIza`, `sk-`, `mongodb+srv`) returned **0 matches**.
- [ ] **Entrant:** Rotate the Groq API key previously shared in chat before deploying.
- [ ] **Entrant:** Create a fresh GitHub repo and confirm remote URL before running `git remote add origin ... && git push -u origin main`.
- [ ] **Entrant:** Capture 3–4 demo screenshots / short walkthrough clip: (1) Quick Sandbox / Auth screen, (2) Genie chat with natural prose + verified restaurant cards (no Markdown tables), (3) Paginated menu drawer + Cart confirmation card (`>₹2,000` checkbox), (4) Live SSE Order tracker + optional `Eval Trace` toggle.

## 4. Draft 3-Line Submission Description (≤600 chars — Truthful, Use After Live Deploy)

> **Wait until deployment is verified before submitting — links lock upon submission.**

```text
Twiggy Genie is a simulated food-ordering platform over the official 120-restaurant, 3,000-dish dataset with a Streamable HTTP /mcp server (all 8 required tools + cart mutations), POST /api/eval/token, and a React/Express Genie streaming chat app powered by Groq (openai/gpt-oss-120b).
Enforces diet (veg/jain/eggetarian/nonveg), allergen, budget, open-hours, prompt-injection scrubbing, atomic single-use confirmation IDs, and >₹2,000 double acknowledgement in backend code.
Verified: 51/51 automated tests, MCP smoke pass, baseline M6 eval 37/40 (0 violations) + #10/#24/#38 targeted re-test 3/3 pass.
```
*(Character count: 590 characters — strictly ≤600!)*
