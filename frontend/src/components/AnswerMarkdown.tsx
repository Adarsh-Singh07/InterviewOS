import ReactMarkdown from 'react-markdown';
import MermaidDiagram from './MermaidDiagram';

interface AnswerMarkdownProps {
  content: string;
  theme?: 'dark' | 'light';
}

interface Part {
  kind: 'text' | 'mermaid';
  content: string;
}

const MERMAID_FENCE = /```mermaid\s*\n([\s\S]*?)```/g;

/** Split streamed markdown into plain-text parts and mermaid diagram parts. */
function splitParts(content: string): Part[] {
  const parts: Part[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  MERMAID_FENCE.lastIndex = 0;
  while ((match = MERMAID_FENCE.exec(content)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ kind: 'text', content: content.slice(lastIndex, match.index) });
    }
    parts.push({ kind: 'mermaid', content: match[1].trim() });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < content.length) {
    parts.push({ kind: 'text', content: content.slice(lastIndex) });
  }
  return parts;
}

/**
 * Renders an answer as markdown, turning ```mermaid fenced blocks into
 * diagrams. Any other fenced code block is left to the markdown renderer.
 */
export default function AnswerMarkdown({ content, theme = 'dark' }: AnswerMarkdownProps) {
  const parts = splitParts(content);
  return (
    <div>
      {parts.map((part, i) =>
        part.kind === 'mermaid' ? (
          <MermaidDiagram key={`mermaid-${i}`} code={part.content} theme={theme} />
        ) : (
          <ReactMarkdown key={`text-${i}`}>{part.content}</ReactMarkdown>
        ),
      )}
    </div>
  );
}
