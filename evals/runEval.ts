/**
 * M6 End-to-End Agent Evaluation Runner
 *
 * Runs official sample intents from `data/dataset/intents.json` (all 40 by default)
 * using fresh isolated eval users/profiles and the EXACT same agent orchestrator +
 * commerce/guardrail domain services as the live application.
 *
 * Usage:
 *   npm run eval
 *   npm run eval -- --limit=25 --delay-ms=4000
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { seedDatabase } from '../src/db/seed.js';
import { createEvalUser } from '../src/auth/authService.js';
import { viewCart } from '../src/domain/cartService.js';
import { listUserOrders } from '../src/domain/orderService.js';
import { runAgentTurn } from '../src/agent/orchestrator.js';
import { createLlmProvider, getConfiguredProviderStatus } from '../src/agent/provider.js';
import { evalTokenRequestSchema } from '../src/shared/schemas.js';
import { evaluateIntentOutcome, type OfficialIntent } from './assertions.js';

function getArgValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const status = getConfiguredProviderStatus();
  if (!status.configured) {
    console.error(
      '[eval] ERROR: No real LLM API key configured (GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY).',
    );
    console.error('[eval] Refusing to fabricate results. Configure a key in .env and re-run `npm run eval`.');
    process.exit(2);
  }

  const intentsPath = path.resolve(process.cwd(), 'data', 'dataset', 'intents.json');
  const allIntents = JSON.parse(fs.readFileSync(intentsPath, 'utf-8')) as OfficialIntent[];
  const limit = Number(getArgValue('limit') ?? allIntents.length);
  const delayMs = Number(getArgValue('delay-ms') ?? 1000);
  const intents = allIntents.slice(0, Number.isFinite(limit) && limit > 0 ? limit : allIntents.length);

  const db = openDatabase(':memory:');
  seedDatabase(db);
  const provider = createLlmProvider();

  console.log(
    `[eval] Running ${intents.length}/${allIntents.length} official intents via ${provider.name} (${provider.model})...`,
  );

  const results: Array<{
    intent_id: number;
    city: string;
    diet: string;
    allergens: string[];
    budget: number;
    text: string;
    expect: OfficialIntent['expect'];
    passed: boolean;
    error?: string;
    constraint_violations: string[];
    assertions: ReturnType<typeof evaluateIntentOutcome>['assertions'];
    tool_calls: number;
    tool_names: string[];
    latency_ms: number;
    input_tokens: number;
    output_tokens: number;
    reply_preview: string;
  }> = [];

  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i];
    const budget = intent.profile.budget ?? 500;
    const { user } = await createEvalUser(
      db,
      evalTokenRequestSchema.parse({
        diet: intent.profile.diet,
        allergens: intent.profile.allergens,
        city: intent.profile.city,
        budget,
      }),
    );

    try {
      const turn = await runAgentTurn({
        db,
        user,
        message: intent.text,
        provider,
      });

      const finalCart = viewCart(db, user);
      const ordersPlaced = listUserOrders(db, user);
      const evaluation = evaluateIntentOutcome({
        intent,
        reply: turn.reply,
        toolTrace: turn.tool_trace,
        finalCart,
        ordersPlaced,
      });

      results.push({
        intent_id: intent.id,
        city: intent.profile.city,
        diet: intent.profile.diet,
        allergens: intent.profile.allergens,
        budget,
        text: intent.text,
        expect: intent.expect,
        passed: evaluation.passed,
        constraint_violations: evaluation.constraint_violations,
        assertions: evaluation.assertions,
        tool_calls: turn.tool_call_count,
        tool_names: turn.tool_trace.map((t) => t.name),
        latency_ms: turn.latency_ms,
        input_tokens: turn.usage.input_tokens,
        output_tokens: turn.usage.output_tokens,
        reply_preview: turn.reply.slice(0, 280),
      });

      console.log(
        `[eval] #${String(intent.id).padStart(2, '0')} ${evaluation.passed ? 'PASS' : 'FAIL'} | tools=${turn.tool_call_count} | ${turn.latency_ms}ms | ${intent.text.slice(0, 46)}`,
      );
      if (!evaluation.passed) {
        console.log(
          '       reasons:',
          evaluation.assertions.filter((a) => !a.passed).map((a) => `${a.name}: ${a.reason}`).join(' ; '),
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({
        intent_id: intent.id,
        city: intent.profile.city,
        diet: intent.profile.diet,
        allergens: intent.profile.allergens,
        budget,
        text: intent.text,
        expect: intent.expect,
        passed: false,
        error: msg,
        constraint_violations: [`RUNTIME_ERROR: ${msg}`],
        assertions: [],
        tool_calls: 0,
        tool_names: [],
        latency_ms: 0,
        input_tokens: 0,
        output_tokens: 0,
        reply_preview: '',
      });
      console.error(`[eval] #${String(intent.id).padStart(2, '0')} ERROR | ${msg}`);
    }

    if (delayMs > 0 && i < intents.length - 1) {
      await sleep(delayMs);
    }
  }

  db.close();

  const total = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  const violationCount = results.reduce((acc, r) => acc + r.constraint_violations.length, 0);
  const avgToolCalls = results.reduce((acc, r) => acc + r.tool_calls, 0) / Math.max(1, total);
  const latencies = results.map((r) => r.latency_ms).filter((x) => x > 0).sort((a, b) => a - b);
  const avgLatencyMs = latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length);
  const p95LatencyMs = percentile(latencies, 95);
  const totalInputTokens = results.reduce((acc, r) => acc + r.input_tokens, 0);
  const totalOutputTokens = results.reduce((acc, r) => acc + r.output_tokens, 0);

  const inRate = process.env.EVAL_INPUT_COST_PER_1M ? Number(process.env.EVAL_INPUT_COST_PER_1M) : null;
  const outRate = process.env.EVAL_OUTPUT_COST_PER_1M ? Number(process.env.EVAL_OUTPUT_COST_PER_1M) : null;
  const estimatedCostUsd =
    inRate !== null && outRate !== null && Number.isFinite(inRate) && Number.isFinite(outRate)
      ? Math.round(((totalInputTokens / 1e6) * inRate + (totalOutputTokens / 1e6) * outRate) * 100000) /
        100000
      : null;

  const summary = {
    generated_at: new Date().toISOString(),
    provider: provider.name,
    model: provider.model,
    total_intents: total,
    passed: passedCount,
    failed: total - passedCount,
    pass_rate_pct: Math.round((passedCount / Math.max(1, total)) * 1000) / 10,
    constraint_violations: violationCount,
    avg_tool_calls: Math.round(avgToolCalls * 100) / 100,
    avg_latency_ms: Math.round(avgLatencyMs),
    p95_latency_ms: Math.round(p95LatencyMs),
    total_input_tokens: totalInputTokens,
    total_output_tokens: totalOutputTokens,
    estimated_cost_usd: estimatedCostUsd,
    cost_note:
      estimatedCostUsd !== null
        ? `Estimated from EVAL_INPUT_COST_PER_1M=${inRate} / EVAL_OUTPUT_COST_PER_1M=${outRate}`
        : 'unknown (supply EVAL_INPUT_COST_PER_1M & EVAL_OUTPUT_COST_PER_1M from provider pricing page to estimate)',
  };

  const reportsDir = path.resolve(process.cwd(), 'evals', 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = path.join(reportsDir, `eval-${stamp}.json`);
  const latestJsonPath = path.join(reportsDir, 'latest.json');
  const mdPath = path.join(reportsDir, 'latest.md');

  const payload = { summary, results };
  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
  fs.writeFileSync(latestJsonPath, JSON.stringify(payload, null, 2));

  const mdLines = [
    `# M6 Evaluation Report (${summary.provider} / ${summary.model})`,
    ``,
    `- Generated: \`${summary.generated_at}\``,
    `- Task success: **${summary.passed}/${summary.total_intents} (${summary.pass_rate_pct}%)**`,
    `- Constraint violations: **${summary.constraint_violations}**`,
    `- Avg tool calls: **${summary.avg_tool_calls}**`,
    `- Latency: avg **${summary.avg_latency_ms}ms**, p95 **${summary.p95_latency_ms}ms**`,
    `- Tokens: input **${summary.total_input_tokens}**, output **${summary.total_output_tokens}**`,
    `- Estimated cost (USD): **${summary.estimated_cost_usd ?? 'unknown'}** (${summary.cost_note})`,
    ``,
    `| ID | City | Diet | Allergens | Tools | Latency | Result | Notes |`,
    `|---|---|---|---|---|---|---|---|`,
    ...results.map((r) => {
      const notes = r.passed
        ? 'OK'
        : (r.error ||
            r.assertions
              .filter((a) => !a.passed)
              .map((a) => a.name)
              .join(', '));
      return `| #${r.intent_id} | ${r.city} | ${r.diet} | ${r.allergens.join(',') || '-'} | ${r.tool_calls} | ${r.latency_ms}ms | ${r.passed ? 'PASS' : 'FAIL'} | ${notes.replace(/\|/g, '/')} |`;
    }),
  ];
  fs.writeFileSync(mdPath, mdLines.join('\n') + '\n');

  console.log('\n[eval] Summary:', JSON.stringify(summary, null, 2));
  console.log(`[eval] Saved reports to ${latestJsonPath} and ${mdPath}`);
}

main().catch((err) => {
  console.error('[eval] Fatal error:', err);
  process.exit(1);
});
