/**
 * Client-side mirror of backend/app/services/answer/validators.py
 * sanitize_answer(), for streamed text.
 *
 * The backend sanitizes the finished answer before storing it, but the
 * frontend renders answer chunks live as they stream in, so the same
 * rules run here on every text part before render. That keeps the Copilot
 * view, the overlay, and the phone mirror free of hashtags, asterisks,
 * markdown headings, bold/italic markers, backticks and emoji labels,
 * even if the model disobeys the plain-text prompt mid-stream.
 *
 * Fenced code blocks are split out by AnswerMarkdown before this runs,
 * so this function only ever sees prose.
 */
export function stripAnswerText(text: string): string {
  let out = text || '';
  // Leading "⭐ **Answer:**" / "Answer:" label (may appear mid-stream).
  out = out.replace(/^\s*(?:⭐\s*)?(?:\*\*Answer:\*\*|__Answer:__|Answer:)\s*/gm, '');
  out = out.replace(/^\s*⭐\s*/gm, '');
  // Markdown headings -> plain lines.
  out = out.replace(/^#{1,6}\s+/gm, '');
  // Hashtags -> plain words. C# is kept: only strip # at a word boundary
  // where the previous char is not a word char.
  out = out.replace(/(?<![\w#])#(?=[A-Za-z])/g, '');
  // Horizontal rules.
  out = out.replace(/^\s*(---+|\*\*\*+|___+)\s*$/gm, '');
  // Blockquotes.
  out = out.replace(/^>\s?/gm, '');
  // Asterisk/plus bullets -> dash bullets.
  out = out.replace(/^(\s*)[*+]\s+/gm, '$1- ');
  // Strikethrough, bold, italic.
  out = out.replace(/~~(.+?)~~/g, '$1');
  out = out.replace(/(\*\*|__)(.+?)\1/g, '$2');
  out = out.replace(/(?<![\w*])\*([^*\n]+?)\*(?![\w*])/g, '$1');
  out = out.replace(/(?<![\w_])_([^_\n]+?)_(?![\w_])/g, '$1');
  // Inline code -> plain text; links -> link text.
  out = out.replace(/`([^`\n]+?)`/g, '$1');
  out = out.replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, '$1');
  // Em/en dashes with spaces -> comma (reads cleanly aloud).
  out = out.replace(/\s—\s/g, ', ');
  out = out.replace(/\s–\s/g, ', ');
  // Collapse blank-line runs; trim trailing space per line.
  const lines = out.split('\n').map((l) => l.replace(/\s+$/, ''));
  const cleaned: string[] = [];
  let blanks = 0;
  for (const line of lines) {
    if (line.trim() === '') {
      blanks += 1;
      if (blanks > 1) continue;
    } else {
      blanks = 0;
    }
    cleaned.push(line);
  }
  return cleaned.join('\n').trim();
}
