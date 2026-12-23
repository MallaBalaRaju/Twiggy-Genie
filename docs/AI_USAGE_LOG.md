# AI Usage Log (Honest Attribution)

Sole Entrant: Project Owner (reviews, tests, understands, and approves all code before submission).  
AI Implementation Partner: Antigravity (Gemini Helium High).

| Date (IST) | Milestone / Area | AI Contribution | Entrant Review / Action |
|---|---|---|---|
| 2026-12-23 | Dataset Audit & Planning | Downloaded and inspected `twiggy_genie_v1.zip` (120 restaurants, 3,000 dishes, 40 intents), documented schema discrepancies, 9 closed restaurants, 12 overnight restaurants, and 8 prompt-injection descriptions. Drafted `ARCHITECTURE.md`, `docs/CHECKLIST.md`, and `.env.example`. | Pending entrant review |
| 2026-12-24 | Milestone 1 (Core API & Tests) | Scaffolded TypeScript/Vite project, SQLite schema & idempotent seeder (120/3,000), bcrypt/JWT auth, `/api/eval/token`, shared guardrails (diet, allergens, aliases, unknown caution, open hours, >₹2,000, injection scrubbing), geo/ETA, cart, atomic confirmation state machine, order simulator, REST routes, and 24 passing Vitest tests. | Pending entrant review |
| 2026-12-24 | Milestone 2 (MCP Server & Proof) | Implemented stateless Streamable HTTP `/mcp` using `@modelcontextprotocol/sdk` (`registerTool` + `StreamableHTTPServerTransport`), per-request bearer-bound isolation, exact 8 required tools + `update_cart_item`/`remove_cart_item`, `tests/mcp.test.ts` (27/27 passing), and `scripts/smoke-mcp.ts` verified live on localhost. | Pending entrant review |
| 2026-12-24 | Milestone 3 (Agent & Streaming UI) | Built provider adapter (`gemini`/`groq`/`openrouter`), SSE streaming orchestrator with confirmation & >₹2,000 safety gates (caught & fixed a regex bug via unit test), React 19/Vite/Tailwind v4 web app (Quick Sandbox/Auth, Profile Drawer, Streaming Chat, Tool Trace, Live Cart, G3 SSE Order Tracker, G2 Preference Memory, Explore), passing 30/30 tests + production build. | Pending entrant review |
| 2026-12-24 | Milestone 4 Prep (Evals, Docs & Build Fix) | Wrote M6 eval runner (`evals/runEval.ts`) + deterministic assertions (`evals/assertions.ts`), `README.md`, `docs/WALKTHROUGH_STUDY_GUIDE.md`. Caught and fixed missing `schema.sql` copy in `build:server`, verified compiled server + `npm run smoke:mcp` against `:3000`, secret scan clean. Browser click-through paused (Chrome remote debugging off); live eval & deploy await API key and host approval. | Pending entrant review |

*Note: Updated honestly at each milestone. No fabricated metrics, tests, or commit history.*
