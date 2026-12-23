import { Router } from 'express';
import type { AppDb } from '../../db/connection.js';
import { createRequireAuth } from '../../auth/middleware.js';
import {
  createChatSession,
  getChatSession,
  listChatSessions,
  runAgentTurn,
} from '../../agent/orchestrator.js';
import { getConfiguredProviderStatus } from '../../agent/provider.js';
import { chatRequestSchema } from '../../shared/schemas.js';
import { AppError, isAppError } from '../../domain/errors.js';

export function createChatRouter(db: AppDb): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);

  router.get('/status', (_req, res) => {
    res.json(getConfiguredProviderStatus());
  });

  router.get('/sessions', requireAuth, (req, res) => {
    res.json({ sessions: listChatSessions(db, req.authUser!.id) });
  });

  router.post('/sessions', requireAuth, (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title : undefined;
    res.status(201).json(createChatSession(db, req.authUser!.id, title));
  });

  router.get('/sessions/:id', requireAuth, (req, res, next) => {
    try {
      res.json(getChatSession(db, req.authUser!.id, String(req.params.id)));
    } catch (err) {
      next(err);
    }
  });

  /**
   * Synchronous JSON endpoint (used by automated evals/clients that don't consume SSE).
   * Calls the exact same orchestrator and tool services as streaming /api/chat.
   */
  router.post('/sync', requireAuth, async (req, res, next) => {
    try {
      const parsed = chatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('VALIDATION_ERROR', 'Invalid chat message.', 400, parsed.error.flatten());
      }
      const result = await runAgentTurn({
        db,
        user: req.authUser!,
        message: parsed.data.message,
        sessionId: parsed.data.session_id,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  /**
   * G1: Streaming SSE Genie chat with live tool-call trace, cart updates, preview & order updates.
   */
  router.post('/', requireAuth, async (req, res, next) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      next(new AppError('VALIDATION_ERROR', 'Invalid chat message.', 400, parsed.error.flatten()));
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const writeEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      await runAgentTurn({
        db,
        user: req.authUser!,
        message: parsed.data.message,
        sessionId: parsed.data.session_id,
        onEvent: (ev) => writeEvent(ev.type, ev.data),
      });
    } catch (err) {
      const payload = isAppError(err)
        ? {
            code: err.code,
            message: err.message,
            ...(err.details !== undefined ? { details: err.details } : {}),
          }
        : {
            code: 'AGENT_ERROR',
            message: 'Genie hit an unexpected issue while replying. Please try again in a moment.',
          };
      // Log only error class/code server-side — never raw auth tokens, API keys, or user prompts
      console.error('[chat] Agent error:', isAppError(err) ? err.code : err instanceof Error ? err.name : 'UnknownError');
      writeEvent('error', payload);
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return router;
}
