import React from 'react';
import { CheckCircle2, Clock, Wrench, XCircle } from 'lucide-react';
import type { ToolTraceEntry } from '../api';

/**
 * Optional evaluator/debug trace view (hidden in normal customer chat).
 * Displays sanitized tool name, pass/fail status, and latency ONLY — no raw args or private payloads.
 */
export function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  if (!trace || trace.length === 0) return null;

  return (
    <div
      className="mt-3 pt-2.5 border-t border-stone-line/80 space-y-1.5"
      aria-label="Evaluator tool execution trace"
    >
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-ink-muted uppercase tracking-wider">
        <Wrench className="w-3 h-3" aria-hidden="true" />
        Eval Trace ({trace.length})
      </div>
      <div className="flex flex-wrap gap-1.5">
        {trace.map((item, idx) => (
          <div
            key={`${item.id}-${idx}`}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-mono ${
              item.ok
                ? 'bg-cream border-stone-line text-ink'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {item.ok ? (
              <CheckCircle2 className="w-3 h-3 text-cardamom shrink-0" aria-label="succeeded" />
            ) : (
              <XCircle className="w-3 h-3 text-red-600 shrink-0" aria-label="failed" />
            )}
            <span className="font-semibold">{item.name}</span>
            <span className="text-[10px] font-sans uppercase font-semibold opacity-75">
              {item.ok ? 'ok' : 'err'}
            </span>
            <span className="inline-flex items-center gap-0.5 text-[10px] text-ink-muted">
              <Clock className="w-2.5 h-2.5" aria-hidden="true" />
              {item.duration_ms}ms
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
