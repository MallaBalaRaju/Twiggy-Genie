import crypto from 'node:crypto';
import type { AppDb } from '../db/connection.js';
import { AppError } from '../domain/errors.js';
import { getUserProfile } from '../auth/authService.js';
import { getUserPreferences } from '../domain/preferenceService.js';
import { viewCart } from '../domain/cartService.js';
import { buildSystemPrompt } from './systemPrompt.js';
import { AGENT_TOOL_DEFINITIONS, executeAgentTool } from './tools.js';
import { createLlmProvider, type LlmMessage, type LlmProvider } from './provider.js';
import { sanitizeAllergenOverclaims } from '../shared/safetyCopy.js';
import type { UserProfile } from '../shared/schemas.js';

export interface ToolTraceEntry {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  duration_ms: number;
  summary: string;
  result: Record<string, unknown>;
}

/**
 * Strips internal identifiers and sensitive/redundant payload fields from tool trace
 * entries before returning them to chat SSE/REST clients or storing in chat_messages.
 * Preserves strictly the verified restaurant card projection needed by the UI.
 */
export function sanitizeTraceForClient(entry: ToolTraceEntry): ToolTraceEntry {
  let safeResult: Record<string, unknown> = {};
  if (entry.ok && entry.name === 'search_restaurants') {
    const r = entry.result;
    const rawList = Array.isArray(r.restaurants) ? (r.restaurants as Array<Record<string, unknown>>) : [];
    safeResult = {
      city: r.city,
      city_available: r.city_available,
      effective_diet: r.effective_diet,
      excluded_allergens: Array.isArray(r.excluded_allergens)
        ? [...new Set(r.excluded_allergens.map((a) => String(a)))]
        : [],
      count: r.count,
      total_matching: r.total_matching,
      restaurants: rawList.map((rest) => ({
        id: rest.id,
        name: rest.name,
        city: rest.city,
        cuisine: rest.cuisine,
        untrusted_description: rest.untrusted_description,
        injection_suspected: rest.injection_suspected,
        rating: rest.rating,
        open_hours: rest.open_hours,
        is_open: rest.is_open,
        open_now: rest.open_now,
        price_band: rest.price_band,
        distance_km: rest.distance_km,
        travel_minutes: rest.travel_minutes,
        min_eta_minutes: rest.min_eta_minutes,
        matching_dish_count: rest.matching_dish_count,
        sample_dishes: rest.sample_dishes,
      })),
    };
  } else if (!entry.ok) {
    safeResult = {
      ok: false,
      code: entry.result.code ?? 'ERROR',
      message: String(entry.result.message ?? 'Action could not be completed.'),
    };
  }

  return {
    id: entry.id,
    name: entry.name,
    args: {},
    ok: entry.ok,
    duration_ms: entry.duration_ms,
    summary: entry.summary,
    result: safeResult,
  };
}

export type AgentEvent =
  | { type: 'session'; data: { session_id: string } }
  | {
      type: 'status';
      data: {
        phase: 'rate_limit' | 'tpm_window' | 'queue_pace';
        attempt: number;
        max_attempts: number;
        wait_seconds: number;
        message: string;
      };
    }
  | { type: 'tool_call'; data: { id: string; name: string; args: Record<string, unknown> } }
  | { type: 'tool_result'; data: ToolTraceEntry }
  | { type: 'delta'; data: { text: string } }
  | { type: 'cart_update'; data: ReturnType<typeof viewCart> }
  | { type: 'preview_update'; data: Record<string, unknown> }
  | { type: 'order_update'; data: Record<string, unknown> }
  | {
      type: 'done';
      data: {
        session_id: string;
        reply: string;
        tool_trace: ToolTraceEntry[];
        usage: { input_tokens: number; output_tokens: number; total_tokens: number };
        provider: string;
        model: string;
        latency_ms: number;
        tool_call_count: number;
      };
    };

const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY_MESSAGES = 6;
const MAX_OLD_ASSISTANT_CHARS = 500;
const READ_ONLY_TOOLS = new Set(['search_restaurants', 'get_menu', 'view_cart', 'track_order']);

const NEGATIVE_OR_AMBIGUOUS = /\b(no|nope|don'?t|do not|cancel|stop|wait|hold on|maybe|later|not now|nah|never|change|swap|remove|instead|make it)\b/i;
const AFFIRMATIVE_CONFIRM = /\b(yes|confirm|confirmed|go ahead|place (the )?order|proceed|looks good|approve|approved|ok|okay|sure|yep|yeah|please order|do it)\b/i;
const HIGH_VALUE_CONFIRM = /\b(high[\s-]?value|above\s*(?:₹|rs\.?|inr)?\s*2,?000|over\s*(?:₹|rs\.?|inr)?\s*2,?000|i\s+(?:explicitly\s+)?(?:acknowledge|understand)|(?:₹|rs\.?|inr)\s*[2-9]\d{3}|[2-9],?\d{3}\s*(?:rupees|inr))\b/i;

export function analyzeConfirmationIntent(
  userMessage: string,
  hasPriorPendingPreview: boolean,
): { allowPlaceOrder: boolean; allowHighValueAck: boolean } {
  if (!hasPriorPendingPreview) {
    return { allowPlaceOrder: false, allowHighValueAck: false };
  }
  const text = userMessage.trim();
  if (!text) return { allowPlaceOrder: false, allowHighValueAck: false };
  if (NEGATIVE_OR_AMBIGUOUS.test(text)) {
    return { allowPlaceOrder: false, allowHighValueAck: false };
  }
  const allowPlaceOrder = AFFIRMATIVE_CONFIRM.test(text);
  const allowHighValueAck = allowPlaceOrder && HIGH_VALUE_CONFIRM.test(text);
  return { allowPlaceOrder, allowHighValueAck };
}

export function createChatSession(db: AppDb, userId: string, title?: string): { id: string; title: string; created_at: string; updated_at: string } {
  const id = `CHAT_${crypto.randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();
  const safeTitle = title?.trim().slice(0, 60) || 'New order chat';
  db.prepare(
    'INSERT INTO chat_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, userId, safeTitle, now, now);
  return { id, title: safeTitle, created_at: now, updated_at: now };
}

export function listChatSessions(db: AppDb, userId: string) {
  return db
    .prepare(
      'SELECT id, title, created_at, updated_at FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30',
    )
    .all(userId) as Array<{ id: string; title: string; created_at: string; updated_at: string }>;
}

export function getChatSession(db: AppDb, userId: string, sessionId: string) {
  const session = db
    .prepare('SELECT id, user_id, title, created_at, updated_at FROM chat_sessions WHERE id = ?')
    .get(sessionId) as { id: string; user_id: string; title: string; created_at: string; updated_at: string } | undefined;
  if (!session) {
    throw new AppError('SESSION_NOT_FOUND', 'Chat session not found.', 404);
  }
  if (session.user_id !== userId) {
    throw new AppError('FORBIDDEN', 'You can only access your own chat sessions.', 403);
  }
  const rows = db
    .prepare(
      'SELECT id, role, content, tool_trace_json, created_at FROM chat_messages WHERE session_id = ? ORDER BY id ASC',
    )
    .all(sessionId) as Array<{
    id: number;
    role: 'user' | 'assistant';
    content: string;
    tool_trace_json: string | null;
    created_at: string;
  }>;

  return {
    session: {
      id: session.id,
      title: session.title,
      created_at: session.created_at,
      updated_at: session.updated_at,
    },
    messages: rows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      tool_trace: r.tool_trace_json ? (JSON.parse(r.tool_trace_json) as ToolTraceEntry[]) : [],
      created_at: r.created_at,
    })),
  };
}

export async function runAgentTurn(params: {
  db: AppDb;
  user: UserProfile;
  message: string;
  sessionId?: string;
  provider?: LlmProvider;
  onEvent?: (event: AgentEvent) => void;
}): Promise<{
  session_id: string;
  reply: string;
  tool_trace: ToolTraceEntry[];
  usage: { input_tokens: number; output_tokens: number; total_tokens: number };
  provider: string;
  model: string;
  latency_ms: number;
  tool_call_count: number;
}> {
  const startMs = Date.now();
  const { db, message, onEvent } = params;
  const user = getUserProfile(db, params.user.id);
  const provider = params.provider ?? createLlmProvider();

  let sessionId = params.sessionId;
  if (sessionId) {
    const existing = getChatSession(db, user.id, sessionId);
    sessionId = existing.session.id;
  } else {
    const created = createChatSession(db, user.id, message.slice(0, 48));
    sessionId = created.id;
  }

  onEvent?.({ type: 'session', data: { session_id: sessionId } });

  const history = getChatSession(db, user.id, sessionId).messages;
  const hasPriorPendingPreview = Boolean(
    db
      .prepare(
        "SELECT 1 FROM order_previews WHERE user_id = ? AND status = 'PENDING' AND expires_at > ? LIMIT 1",
      )
      .get(user.id, new Date().toISOString()),
  );

  // Only allow place_order if a pending preview already existed from a prior turn AND this user message explicitly confirms it
  const guard = analyzeConfirmationIntent(message, hasPriorPendingPreview);

  const prefs = getUserPreferences(db, user);
  const systemPrompt = buildSystemPrompt(user, prefs, hasPriorPendingPreview);

  // Keep only recent conversation context; never truncate active confirmation IDs or current user turn
  const llmMessages: LlmMessage[] = history.slice(-MAX_HISTORY_MESSAGES).map((m, idx, arr) => {
    const isLatestAssistant = m.role === 'assistant' && idx === arr.length - 1;
    const trimmedContent =
      m.role === 'assistant' && !isLatestAssistant && m.content.length > MAX_OLD_ASSISTANT_CHARS
        ? `${m.content.slice(0, MAX_OLD_ASSISTANT_CHARS)}…`
        : m.content;
    return { role: m.role, text: trimmedContent };
  });
  llmMessages.push({ role: 'user', text: message });

  // Persist user message immediately
  const nowIso = new Date().toISOString();
  db.prepare(
    'INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)',
  ).run(sessionId, 'user', message, nowIso);

  const toolTrace: ToolTraceEntry[] = [];
  const readOnlyCache = new Map<string, ReturnType<typeof executeAgentTool>>();
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let finalReply = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await provider.generate({
      systemPrompt,
      messages: llmMessages,
      tools: AGENT_TOOL_DEFINITIONS,
      onTextDelta: (chunk) => {
        onEvent?.({ type: 'delta', data: { text: chunk } });
      },
      onRetryWait: (info) => {
        onEvent?.({
          type: 'status',
          data: {
            phase: info.reason,
            attempt: info.attempt,
            max_attempts: info.maxAttempts,
            wait_seconds: Math.max(1, Math.ceil(info.waitMs / 1000)),
            message: info.message,
          },
        });
      },
    });

    totalInputTokens += result.usage.inputTokens;
    totalOutputTokens += result.usage.outputTokens;

    if (!result.toolCalls || result.toolCalls.length === 0) {
      finalReply = result.text.trim();
      break;
    }

    // Record assistant tool-request turn
    llmMessages.push({
      role: 'assistant',
      text: result.text || undefined,
      toolCalls: result.toolCalls,
    });

    for (const tc of result.toolCalls) {
      onEvent?.({ type: 'tool_call', data: { id: tc.id, name: tc.name, args: tc.args } });
      const t0 = Date.now();
      const cacheKey = READ_ONLY_TOOLS.has(tc.name)
        ? `${tc.name}:${JSON.stringify(Object.keys(tc.args ?? {}).sort().reduce<Record<string, unknown>>((acc, k) => { acc[k] = tc.args[k]; return acc; }, {}))}`
        : null;

      let outcome: ReturnType<typeof executeAgentTool>;
      if (cacheKey && readOnlyCache.has(cacheKey)) {
        outcome = readOnlyCache.get(cacheKey)!;
      } else {
        outcome = executeAgentTool(db, user, tc.name, tc.args, guard);
        if (cacheKey && outcome.ok) {
          readOnlyCache.set(cacheKey, outcome);
        }
        // Any cart/order mutation invalidates cached view_cart snapshot
        if (!READ_ONLY_TOOLS.has(tc.name)) {
          readOnlyCache.clear();
        }
      }
      const durationMs = Date.now() - t0;

      const traceItem: ToolTraceEntry = {
        id: tc.id,
        name: tc.name,
        args: tc.args,
        ok: outcome.ok,
        duration_ms: durationMs,
        summary: outcome.summary,
        result: outcome.data,
      };
      toolTrace.push(traceItem);
      // Emit sanitized trace only (strips user_id, email, profile_version, internal args/payloads)
      onEvent?.({ type: 'tool_result', data: sanitizeTraceForClient(traceItem) });

      if (
        outcome.ok &&
        (tc.name === 'add_to_cart' ||
          tc.name === 'update_cart_item' ||
          tc.name === 'remove_cart_item' ||
          tc.name === 'place_order')
      ) {
        onEvent?.({ type: 'cart_update', data: viewCart(db, getUserProfile(db, user.id)) });
      }
      if (outcome.ok && tc.name === 'preview_order') {
        onEvent?.({ type: 'preview_update', data: outcome.data });
      }
      if (outcome.ok && (tc.name === 'place_order' || tc.name === 'cancel_order' || tc.name === 'track_order')) {
        onEvent?.({ type: 'order_update', data: outcome.data });
      }

      // Feed compact safety-preserving result to the LLM while UI/trace keeps full structured result
      llmMessages.push({
        role: 'tool',
        toolCallId: tc.id,
        toolName: tc.name,
        toolResult: outcome.llmData,
      });
    }

    // If the model emitted useful text alongside tools on last round, keep as fallback
    if (result.text.trim()) {
      finalReply = result.text.trim();
    }
  }

  if (!finalReply) {
    finalReply =
      'I checked the available options for you. Please let me know which dish you would like to order or if you want me to adjust your filters.';
    onEvent?.({ type: 'delta', data: { text: finalReply } });
  }

  // Deterministic safeguard against misleading allergen/kitchen-safety assurances
  finalReply = sanitizeAllergenOverclaims(finalReply).text;

  const sanitizedTrace = toolTrace.map(sanitizeTraceForClient);
  const endIso = new Date().toISOString();
  db.prepare(
    'INSERT INTO chat_messages (session_id, role, content, tool_trace_json, created_at) VALUES (?, ?, ?, ?, ?)',
  ).run(sessionId, 'assistant', finalReply, JSON.stringify(sanitizedTrace), endIso);
  db.prepare('UPDATE chat_sessions SET updated_at = ? WHERE id = ?').run(endIso, sessionId);

  const latencyMs = Date.now() - startMs;
  const donePayload = {
    session_id: sessionId,
    reply: finalReply,
    tool_trace: sanitizedTrace,
    usage: {
      input_tokens: totalInputTokens,
      output_tokens: totalOutputTokens,
      total_tokens: totalInputTokens + totalOutputTokens,
    },
    provider: provider.name,
    model: provider.model,
    latency_ms: latencyMs,
    tool_call_count: sanitizedTrace.length,
  };
  onEvent?.({ type: 'done', data: donePayload });
  return donePayload;
}
