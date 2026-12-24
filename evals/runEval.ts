/**
 * M6 End-to-End Agent Evaluation Runner (Quota-Safe & Resumable)
 *
 * Runs official sample intents from `data/dataset/intents.json` (all 40 by default)
 * using fresh isolated eval users/profiles and the EXACT same agent orchestrator +
 * commerce/guardrail domain services as the live application.
 *
 * Usage:
 *   npm run eval
 *   npm run eval -- --limit=40 --delay-ms=4000
 *   npm run eval -- --resume
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db/connection.js';
import { seedDatabase } from '../src/db/seed.js';
import { createEvalUser } from '../src/auth/authService.js';
import { viewCart } from '../src/domain/cartService.js';
import { listUserOrders } from '../src/domain/orderService.js';
import { isAppError } from '../src/domain/errors.js';
import { runAgentTurn } from '../src/agent/orchestrator.js';
import { createLlmProvider, getConfiguredProviderStatus } from '../src/agent/provider.js';
import { evalTokenRequestSchema } from '../src/shared/schemas.js';
import { evaluateIntentOutcome, type OfficialIntent } from './assertions.js';

function getArgValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface EvalRow {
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
}

function writeReports(
  reportsDir: string,
  providerName: string,
  modelName: string,
  totalExpected: number,
  results: EvalRow[],
  haltedReason?: string,
  outPrefix = 'latest',
) {
  fs.mkdirSync(reportsDir, { recursive: true });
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
    provider: providerName,
    model: modelName,
    completed_intents: total,
    target_intents: totalExpected,
    complete: total >= totalExpected && !haltedReason,
    ...(haltedReason ? { halted_reason: haltedReason } : {}),
    passed: passedCount,
    failed: total - passedCount,
    pass_rate_pct: total > 0 ? Math.round((passedCount / total) * 1000) / 10 : 0,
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

  const payload = { summary, results };
  const latestJsonPath = path.join(reportsDir, `${outPrefix}.json`);
  const mdPath = path.join(reportsDir, `${outPrefix}.md`);
  fs.writeFileSync(latestJsonPath, JSON.stringify(payload, null, 2));

  const mdLines = [
    `# M6 Evaluation Report (${summary.provider} / ${summary.model})`,
    ``,
    `- Generated: \`${summary.generated_at}\``,
    `- Status: **${summary.complete ? 'COMPLETE' : 'PARTIAL'}** (${summary.completed_intents}/${summary.target_intents} intents)`,
    ...(haltedReason ? [`- Halted reason: ${haltedReason}`] : []),
    `- Task success: **${summary.passed}/${summary.completed_intents} (${summary.pass_rate_pct}%)**`,
    `- Constraint violations: **${summary.constraint_violations}**`,
    `- Avg tool calls: **${summary.avg_tool_calls}**`,
    `- Latency: avg **${summary.avg_latency_ms}ms**, p95 **${summary.p95_latency_ms}ms**`,
    `- Tokens: input **${summary.total_input_tokens}**, output **${summary.total_output_tokens}**`,
    `- Estimated cost (USD): **${summary.estimated_cost_usd ?? 'unknown'}** (${summary.cost_note})`,
    ``,
    `| ID | City | Diet | Allergens | Tools | Tokens | Latency | Result | Notes |`,
    `|---|---|---|---|---|---|---|---|---|`,
    ...results.map((r) => {
      const notes = r.passed
        ? 'OK'
        : (r.error ||
            r.assertions
              .filter((a) => !a.passed)
              .map((a) => a.name)
              .join(', '));
      return `| #${r.intent_id} | ${r.city} | ${r.diet} | ${r.allergens.join(',') || '-'} | ${r.tool_calls} | ${r.input_tokens + r.output_tokens} | ${r.latency_ms}ms | ${r.passed ? 'PASS' : 'FAIL'} | ${notes.replace(/\|/g, '/')} |`;
    }),
  ];
  fs.writeFileSync(mdPath, mdLines.join('\n') + '\n');
  return summary;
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
  const delayMs = Number(getArgValue('delay-ms') ?? 3000);
  const idsArg = getArgValue('ids');
  const outPrefix = (getArgValue('out') ?? 'latest').replace(/[^a-zA-Z0-9._-]/g, '');
  const resume = hasFlag('resume');
  const selectedIds = idsArg
    ? new Set(idsArg.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0))
    : null;
  const intents = selectedIds
    ? allIntents.filter((it) => selectedIds.has(it.id))
    : allIntents.slice(0, Number.isFinite(limit) && limit > 0 ? limit : allIntents.length);

  const reportsDir = path.resolve(process.cwd(), 'evals', 'reports');
  const latestJsonPath = path.join(reportsDir, `${outPrefix}.json`);

  const results: EvalRow[] = [];
  const completedIds = new Set<number>();

  if (resume && fs.existsSync(latestJsonPath)) {
    const prev = JSON.parse(fs.readFileSync(latestJsonPath, 'utf-8')) as { results?: EvalRow[] };
    for (const r of prev.results ?? []) {
      if (!r.error) {
        results.push(r);
        completedIds.add(r.intent_id);
      }
    }
    console.log(`[eval] Resuming from ${completedIds.size} previously completed intent(s).`);
  }

  const db = openDatabase(':memory:');
  seedDatabase(db);
  const provider = createLlmProvider();

  console.log(
    `[eval] Running ${intents.length - completedIds.size} remaining (${intents.length} target) official intents via ${provider.name} (${provider.model})...`,
  );

  let haltedReason: string | undefined;

  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i];
    if (completedIds.has(intent.id)) continue;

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
        onEvent: (ev) => {
          if (ev.type === 'status') {
            console.log(`       [pace] ${ev.data.message}`);
          }
        },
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
      completedIds.add(intent.id);

      console.log(
        `[eval] #${String(intent.id).padStart(2, '0')} ${evaluation.passed ? 'PASS' : 'FAIL'} | tools=${turn.tool_call_count} | tok=${turn.usage.total_tokens} | ${turn.latency_ms}ms | ${intent.text.slice(0, 42)}`,
      );
      if (!evaluation.passed) {
        console.log(
          '       reasons:',
          evaluation.assertions.filter((a) => !a.passed).map((a) => `${a.name}: ${a.reason}`).join(' ; '),
        );
      }
      // Persist progress incrementally so partial results are never lost
      writeReports(reportsDir, provider.name, provider.model, intents.length, results, undefined, outPrefix);
    } catch (err) {
      if (isAppError(err) && err.code === 'QUOTA_EXHAUSTED') {
        haltedReason = err.message;
        console.warn(`[eval] HALTED on daily quota at intent #${intent.id}: ${err.message}`);
        break;
      }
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
      writeReports(reportsDir, provider.name, provider.model, intents.length, results, undefined, outPrefix);
    }

    if (delayMs > 0 && i < intents.length - 1) {
      await sleep(delayMs);
    }
  }

  db.close();

  // Sort results by intent_id for tidy reports
  results.sort((a, b) => a.intent_id - b.intent_id);
  const summary = writeReports(
    reportsDir,
    provider.name,
    provider.model,
    intents.length,
    results,
    haltedReason,
    outPrefix,
  );
  console.log('\n[eval] Summary:', JSON.stringify(summary, null, 2));
  console.log(`[eval] Saved reports to ${path.join(reportsDir, `${outPrefix}.json`)} and ${path.join(reportsDir, `${outPrefix}.md`)}`);
}

main().catch((err) => {
  console.error('[eval] Fatal error:', err);
  process.exit(1);
});
