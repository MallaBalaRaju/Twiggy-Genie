import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Wrench, CheckCircle2, XCircle, Clock } from 'lucide-react';
import type { ToolTraceEntry } from '../api';

export function ToolTrace({ trace }: { trace: ToolTraceEntry[] }) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  if (!trace || trace.length === 0) return null;

  return (
    <div className="mt-2.5 space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-muted uppercase tracking-wider">
        <Wrench className="w-3 h-3" />
        Tool trace ({trace.length})
      </div>
      <div className="space-y-1">
        {trace.map((item, idx) => {
          const isOpen = openIdx === idx;
          return (
            <div
              key={`${item.id}-${idx}`}
              className={`rounded-xl border text-xs overflow-hidden ${
                item.ok
                  ? 'bg-cream border-stone-line'
                  : 'bg-red-50/70 border-red-200'
              }`}
            >
              <button
                type="button"
                onClick={() => setOpenIdx(isOpen ? null : idx)}
                className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-black/[0.02]"
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                )}
                {item.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-cardamom shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                )}
                <span className="font-mono font-semibold text-ink shrink-0">{item.name}</span>
                <span className="text-ink-muted truncate flex-1">{item.summary}</span>
                <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-ink-muted shrink-0">
                  <Clock className="w-3 h-3" />
                  {item.duration_ms}ms
                </span>
              </button>
              {isOpen && (
                <div className="px-3 pb-3 pt-1 border-t border-stone-line/80 bg-white/80 font-mono text-[11px] space-y-2">
                  <div>
                    <div className="text-[10px] font-sans font-semibold text-ink-muted uppercase mb-0.5">
                      Arguments
                    </div>
                    <pre className="overflow-x-auto bg-cream p-2 rounded-lg text-ink">
                      {JSON.stringify(item.args, null, 2)}
                    </pre>
                  </div>
                  {item.result && (
                    <div>
                      <div className="text-[10px] font-sans font-semibold text-ink-muted uppercase mb-0.5">
                        Output
                      </div>
                      <pre className="overflow-x-auto bg-cream p-2 rounded-lg max-h-48 text-ink">
                        {JSON.stringify(item.result, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
