import { useEffect, useId, useRef, useState } from 'react';

interface MermaidDiagramProps {
  code: string;
  theme?: 'dark' | 'light';
}

/**
 * Strip syntax Mermaid most often chokes on: HTML-ish tags, unsupported
 * characters in node labels, stray semicolons, and `style`/`classDef`
 * lines the strict renderer rejects. Returns a best-effort cleaned spec.
 */
export function sanitiseMermaidSpec(code: string): string {
  let out = code;
  // Drop HTML tags and markdown links inside labels.
  out = out.replace(/<[^>]*>/g, '');
  // Remove style/classDef/class lines (often reference undefined ids).
  out = out
    .split('\n')
    .filter((line) => !/^\s*(style|classDef|class|linkStyle)\b/.test(line))
    .join('\n');
  // Mermaid dislikes parentheses/brackets inside unquoted labels; quote
  // simple `A[Label (with parens)]` shapes by replacing inner parens.
  out = out.replace(/\[([^\]]*)\]/g, (_m, label: string) => `[${label.replace(/[()]/g, '')}]`);
  out = out.replace(/\(([^)]*)\)/g, (_m, label: string) => `(${label.replace(/[[\]]/g, '')})`);
  // Collapse duplicate blank lines and trim trailing semicolons.
  out = out
    .split('\n')
    .map((line) => line.replace(/;+\s*$/, ''))
    .filter((line, i, arr) => line.trim() !== '' || arr[i - 1]?.trim() !== '')
    .join('\n')
    .trim();
  return out;
}

/**
 * Renders a single Mermaid diagram. The mermaid library is loaded lazily
 * (dynamic import) so it is only fetched when an answer actually contains
 * a diagram. On render failure it retries once with a sanitised spec
 * before falling back to the raw block as code.
 */
export default function MermaidDiagram({ code, theme = 'dark' }: MermaidDiagramProps) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [repaired, setRepaired] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setRepaired(false);
    const render = async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
        });
        const renderOne = async (spec: string) => {
          const { svg } = await mermaid.render(`mermaid-${id}`, spec);
          if (!cancelled && containerRef.current) {
            containerRef.current.innerHTML = svg;
          }
        };
        try {
          await renderOne(code);
        } catch (firstError) {
          // Retry once with a cleaned spec.
          const cleaned = sanitiseMermaidSpec(code);
          if (cleaned && cleaned !== code) {
            try {
              await renderOne(cleaned);
              if (!cancelled) setRepaired(true);
              return;
            } catch {
              /* fall through to the code-block fallback */
            }
          }
          throw firstError;
        }
      } catch (e) {
        console.error('Mermaid render failed:', e);
        if (!cancelled) setFailed(true);
      }
    };
    render();
    return () => {
      cancelled = true;
    };
  }, [code, id, theme]);

  if (failed) {
    return (
      <pre className="overflow-x-auto rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 p-4 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
        {code}
      </pre>
    );
  }

  return (
    <div>
      {repaired && (
        <p className="text-[10px] font-mono text-amber-600 dark:text-amber-400 mb-1">
          Diagram repaired automatically — some styling was removed to render it.
        </p>
      )}
      <div
        ref={containerRef}
        className="my-4 overflow-x-auto rounded-xl bg-white dark:bg-white/5 border border-slate-200 dark:border-white/10 p-4 [&_svg]:max-w-full [&_svg]:h-auto"
        aria-label="Diagram"
      />
    </div>
  );
}
