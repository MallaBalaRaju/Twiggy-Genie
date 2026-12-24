import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { sanitizeAllergenOverclaims } from '../../shared/safetyCopy';

interface Props {
  content: string;
  /** Strips GFM tables when structured restaurant cards already present the data. */
  stripTables?: boolean;
  /** Restaurant names already rendered as cards — strips duplicate bullet/numbered list lines. */
  dedupeRestaurantNames?: string[];
}

/** Removes GFM pipe-table blocks cleanly while keeping surrounding natural prose intact. */
export function stripMarkdownTables(md: string): string {
  const lines = md.split('\n');
  const kept: string[] = [];
  let inTable = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const looksLikeTableRow =
      /^\|.*\|$/.test(trimmed) || (trimmed.includes('|') && /^\s*[:\-|\s]+\s*$/.test(trimmed));
    const nextIsSeparator =
      i + 1 < lines.length &&
      /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(lines[i + 1].trim());

    if (!inTable && looksLikeTableRow && nextIsSeparator) {
      inTable = true;
      continue;
    }
    if (inTable) {
      if (looksLikeTableRow && trimmed.length > 0) {
        continue;
      }
      inTable = false;
      if (trimmed === '') continue;
    }
    kept.push(lines[i]);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Removes bulleted/numbered list lines that duplicate restaurants already shown as cards
 * so normal chat reads cleanly: concise intro + cards + follow-up.
 */
export function stripDuplicateRestaurantList(md: string, restaurantNames: string[]): string {
  if (restaurantNames.length === 0) return md;
  const normalizedNames = restaurantNames.map((n) => n.trim().toLowerCase().replace(/\s+/g, ' '));

  const lines = md.split('\n');
  const kept = lines.filter((line) => {
    const trimmed = line.trim();
    const isListItem = /^([-*+]|\d+[.)])\s+/.test(trimmed);
    if (!isListItem) return true;
    const normLine = trimmed.toLowerCase().replace(/\s+/g, ' ');
    return !normalizedNames.some((name) => name.length >= 3 && normLine.includes(name));
  });

  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Safely renders assistant Markdown (GFM tables, bold, lists, inline code)
 * with raw HTML disabled (`skipHtml` + no `rehype-raw`) to prevent XSS.
 */
export function MarkdownMessage({
  content,
  stripTables = false,
  dedupeRestaurantNames,
}: Props) {
  let rendered = stripTables ? stripMarkdownTables(content) : content;
  if (dedupeRestaurantNames && dedupeRestaurantNames.length > 0) {
    rendered = stripDuplicateRestaurantList(rendered, dedupeRestaurantNames);
  }
  // Apply deterministic overclaim guard to streaming output, fresh replies, AND saved history
  rendered = sanitizeAllergenOverclaims(rendered).text;
  if (!rendered) return null;

  return (
    <div className="text-[14.5px] leading-[1.6] text-ink space-y-2 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          p: ({ children }) => <p className="leading-[1.6] last:mb-0">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
          em: ({ children }) => <em className="italic">{children}</em>,
          h1: ({ children }) => (
            <h3 className="text-base font-bold text-ink mt-3 first:mt-0">{children}</h3>
          ),
          h2: ({ children }) => (
            <h3 className="text-sm font-bold text-ink mt-3 first:mt-0">{children}</h3>
          ),
          h3: ({ children }) => (
            <h4 className="text-sm font-semibold text-ink mt-2.5 first:mt-0">{children}</h4>
          ),
          ul: ({ children }) => (
            <ul className="list-disc pl-5 space-y-1 marker:text-spice">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1 marker:text-spice marker:font-semibold">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-spice/60 pl-3 py-0.5 text-ink-muted italic bg-cream/60 rounded-r-lg">
              {children}
            </blockquote>
          ),
          code: ({ className, children }) => {
            const isBlock = Boolean(className?.includes('language-'));
            if (isBlock) {
              return (
                <code className="block font-mono text-xs bg-cream border border-stone-line rounded-xl p-3 overflow-x-auto text-ink">
                  {children}
                </code>
              );
            }
            return (
              <code className="font-mono text-[12px] px-1.5 py-0.5 rounded-md bg-cream border border-stone-line text-ink">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <pre className="my-2 overflow-x-auto">{children}</pre>,
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-xl border border-stone-line bg-white">
              <table className="w-full min-w-[340px] text-left border-collapse text-xs">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-cream border-b border-stone-line">{children}</thead>
          ),
          th: ({ children }) => (
            <th className="px-3 py-2 font-semibold text-ink whitespace-nowrap">{children}</th>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-stone-line/70">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-cream/40 transition-colors">{children}</tr>,
          td: ({ children }) => <td className="px-3 py-2 text-ink align-top">{children}</td>,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-spice-dark underline underline-offset-2 hover:text-spice"
            >
              {children}
            </a>
          ),
          hr: () => <hr className="border-stone-line my-3" />,
        }}
      >
        {rendered}
      </ReactMarkdown>
    </div>
  );
}
