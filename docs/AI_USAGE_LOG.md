# AI Usage Log (Honest Attribution)

Sole Entrant: Project Owner (reviews, tests, understands, and approves all code before submission).  
AI Implementation Partner: Antigravity (Gemini Helium High).

| Date (IST) | Milestone / Area | AI Contribution | Entrant Review / Action |
|---|---|---|---|
| 2026-12-23 | Dataset Audit & Planning | Downloaded and inspected `twiggy_genie_v1.zip` (120 restaurants, 3,000 dishes, 40 intents), documented schema discrepancies, 9 closed restaurants, 12 overnight restaurants, and 8 prompt-injection descriptions. Drafted `ARCHITECTURE.md`, `docs/CHECKLIST.md`, and `.env.example`. | Pending entrant review |
| 2026-12-24 | Milestone 1 (Core API & Tests) | Scaffolded TypeScript/Vite project, SQLite schema & idempotent seeder (120/3,000), bcrypt/JWT auth, `/api/eval/token`, shared guardrails (diet, allergens, aliases, unknown caution, open hours, >₹2,000, injection scrubbing), geo/ETA, cart, atomic confirmation state machine, order simulator, REST routes, and 24 passing Vitest tests. | Pending entrant review |

*Note: Updated honestly at each milestone. No fabricated metrics, tests, or commit history.*
