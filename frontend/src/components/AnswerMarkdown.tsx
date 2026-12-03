import MermaidDiagram from './MermaidDiagram';
import { stripAnswerText } from '../lib/sanitizeAnswer';

interface AnswerMarkdownProps {
  content: string;
  theme?: 'dark' | 'light';
}

type Part =
  | { kind: 'text'; content: string }
  | { kind: 'mermaid'; content: string }
  | { kind: 'code'; lang: string; content: string };

const FENCE_RE = /```(\w*)\n([\s\S]*?)```/g;

/** Split streamed content into plain-text, mermaid and code parts. */
function splitParts(content: string): Part[] {
  const parts: Part[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  FENCE_RE.lastIndex = 0;
  while ((match = FENCE_RE.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ kind: 'text', content: content.slice(lastIndex, match.index) });
    }
    const lang = (match[1] || '').trim().toLowerCase();
    if (lang === 'mermaid') {
      parts.push({ kind: 'mermaid', content: match[2].trim() });
    } else {
      parts.push({ kind: 'code', lang, content: match[2].replace(/\n$/, '') });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    parts.push({ kind: 'text', content: content.slice(lastIndex) });
  }
  return parts;
}

const NUMBERED_RE = /^\d+[.)]\s+/;
const BULLET_RE = /^-\s+/;

/**
 * Render sanitized plain text as structured HTML: short paragraphs, real
 * ordered/unordered lists, nothing else. Answers are plain text by
 * contract (see the backend ANSWER FORMAT rule), so there is no markdown
 * left to interpret here — no hashtags, no asterisks, no headings.
 */
function PlainText({ content }: { content: string }) {
  const clean = stripAnswerText(content);
  if (!clean) return null;
  const lines = clean.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    if (NUMBERED_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && NUMBERED_RE.test(lines[i])) {
        items.push(lines[i].replace(NUMBERED_RE, '').trim());
        i += 1;
      }
      blocks.push(
        <ol key={key++} className="list-decimal pl-5 my-3 space-y-1.5">
          {items.map((item, j) => (
            <li key={j}>{item}</li>
          ))}
        </ol>,
      );
      continue;
    }
    if (BULLET_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && BULLET_RE.test(lines[i])) {
        items.push(lines[i].replace(BULLET_RE, '').trim());
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="list-disc pl-5 my-3 space-y-1.5">
          {items.map((item, j) => (
            <li key={j}>{item}</li>
          ))}
        </ul>,
      );
      continue;
    }
    // Paragraph: gather consecutive non-blank, non-list lines.
    const para: string[] = [line.trim()];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !NUMBERED_RE.test(lines[i]) &&
      !BULLET_RE.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={key++} className="mb-4 last:mb-0">
        {para.join(' ')}
      </p>,
    );
  }
  return <>{blocks}</>;
}

/**
 * Renders an interview answer as clean plain text, turning ```mermaid
 * fenced blocks into diagrams and other fenced blocks into code samples.
 * Any residual markdown in the prose is stripped before render, so the
 * overlay and the phone mirror never show hashtags or asterisks.
 */
export default function AnswerMarkdown({ content, theme = 'dark' }: AnswerMarkdownProps) {
  const parts = splitParts(content);
  return (
    <div>
      {parts.map((part, i) =>
        part.kind === 'mermaid' ? (
          <MermaidDiagram key={`mermaid-${i}`} code={part.content} theme={theme} />
        ) : part.kind === 'code' ? (
          <pre
            key={`code-${i}`}
            className="my-3 overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[13px] leading-relaxed text-slate-800 dark:border-white/10 dark:bg-black/40 dark:text-slate-200"
          >
            <code>{part.content}</code>
          </pre>
        ) : (
          <PlainText key={`text-${i}`} content={part.content} />
        ),
      )}
    </div>
  );
}
