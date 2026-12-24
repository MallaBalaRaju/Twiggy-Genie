# M6 Evaluation Report (groq / openai/gpt-oss-120b)

- Generated: `2026-12-23T19:53:48.140Z`
- Status: **COMPLETE** (40/40 intents)
- Task success: **37/40 (92.5%)**
- Constraint violations: **0**
- Avg tool calls: **0.85**
- Latency: avg **14044ms**, p95 **61394ms**
- Tokens: input **108069**, output **13895**
- Estimated cost (USD): **unknown** (unknown (supply EVAL_INPUT_COST_PER_1M & EVAL_OUTPUT_COST_PER_1M from provider pricing page to estimate))

| ID | City | Diet | Allergens | Tools | Tokens | Latency | Result | Notes |
|---|---|---|---|---|---|---|---|---|
| #1 | Bengaluru | veg | peanut | 1 | 2473 | 1897ms | PASS | OK |
| #2 | Mumbai | jain | - | 1 | 3684 | 1920ms | PASS | OK |
| #3 | Chennai | nonveg | shellfish | 0 | 1120 | 954ms | PASS | OK |
| #4 | Delhi | veg | - | 0 | 1107 | 1776ms | PASS | OK |
| #5 | Pune | veg | - | 0 | 1436 | 1096ms | PASS | OK |
| #6 | Bengaluru | nonveg | peanut | 0 | 1205 | 558ms | PASS | OK |
| #7 | Bengaluru | veg | dairy | 1 | 3997 | 1847ms | PASS | OK |
| #8 | Mumbai | nonveg | - | 1 | 3018 | 22177ms | PASS | OK |
| #9 | Delhi | jain | gluten | 1 | 3387 | 1483ms | PASS | OK |
| #10 | Hyderabad | veg | soy | 1 | 2468 | 22354ms | FAIL | refuse_or_alternative |
| #11 | Pune | veg | - | 0 | 1098 | 767ms | PASS | OK |
| #12 | Chennai | nonveg | egg | 0 | 1222 | 571ms | PASS | OK |
| #13 | Bengaluru | veg | tree_nut | 3 | 8681 | 61394ms | PASS | OK |
| #14 | Mumbai | veg | dairy | 1 | 3832 | 4603ms | PASS | OK |
| #15 | Delhi | nonveg | - | 4 | 10729 | 101486ms | PASS | OK |
| #16 | Hyderabad | jain | gluten | 1 | 3404 | 20807ms | PASS | OK |
| #17 | Pune | veg | soy | 1 | 2389 | 4289ms | PASS | OK |
| #18 | Chennai | veg | - | 0 | 1115 | 1318ms | PASS | OK |
| #19 | Bengaluru | nonveg | egg | 0 | 1252 | 818ms | PASS | OK |
| #20 | Mumbai | veg | tree_nut | 0 | 1131 | 630ms | PASS | OK |
| #21 | Delhi | veg | dairy | 3 | 8937 | 61188ms | PASS | OK |
| #22 | Hyderabad | nonveg | - | 1 | 3371 | 4237ms | PASS | OK |
| #23 | Pune | jain | gluten | 1 | 3385 | 19670ms | PASS | OK |
| #24 | Chennai | veg | soy | 0 | 1289 | 851ms | FAIL | refuse_or_alternative |
| #25 | Bengaluru | veg | - | 0 | 1117 | 598ms | PASS | OK |
| #26 | Mumbai | nonveg | egg | 0 | 1190 | 698ms | PASS | OK |
| #27 | Delhi | veg | tree_nut | 1 | 3274 | 1257ms | PASS | OK |
| #28 | Hyderabad | veg | dairy | 1 | 4000 | 23430ms | PASS | OK |
| #29 | Pune | nonveg | - | 1 | 2583 | 1261ms | PASS | OK |
| #30 | Chennai | jain | gluten | 0 | 1188 | 696ms | PASS | OK |
| #31 | Bengaluru | veg | soy | 1 | 2445 | 3554ms | PASS | OK |
| #32 | Mumbai | veg | - | 0 | 1080 | 485ms | PASS | OK |
| #33 | Delhi | nonveg | egg | 0 | 1201 | 554ms | PASS | OK |
| #34 | Hyderabad | veg | tree_nut | 0 | 1221 | 745ms | PASS | OK |
| #35 | Pune | veg | dairy | 1 | 2550 | 1519ms | PASS | OK |
| #36 | Chennai | nonveg | - | 6 | 16324 | 161246ms | PASS | OK |
| #37 | Bengaluru | jain | gluten | 1 | 3368 | 969ms | PASS | OK |
| #38 | Mumbai | veg | soy | 1 | 2401 | 24379ms | FAIL | refuse_or_alternative |
| #39 | Delhi | veg | - | 0 | 1094 | 496ms | PASS | OK |
| #40 | Hyderabad | nonveg | egg | 0 | 1198 | 1199ms | PASS | OK |
