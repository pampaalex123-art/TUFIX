export type TermsInline =
  | { type: 'text'; value: string }
  | { type: 'bold'; children: TermsInline[] }
  | { type: 'link'; href: string; children: TermsInline[] };

export type TermsBlock =
  | { type: 'heading'; level: 1 | 2 | 3; children: TermsInline[] }
  | { type: 'paragraph'; lines: TermsInline[][] }
  | { type: 'ul'; items: TermsInline[][] }
  | { type: 'ol'; items: TermsInline[][] };

const SAFE_LINK = /^(https?:|mailto:)/i;

export function isSafeTermsHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    decoded = trimmed;
  }
  if (/[\u0000-\u001F\u007F]/.test(decoded)) return false;
  const schemeMatch = decoded.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (!schemeMatch) return false;
  return SAFE_LINK.test(decoded);
}

function parseInline(source: string): TermsInline[] {
  const nodes: TermsInline[] = [];
  let i = 0;

  const pushText = (value: string) => {
    if (!value) return;
    const last = nodes[nodes.length - 1];
    if (last?.type === 'text') last.value += value;
    else nodes.push({ type: 'text', value });
  };

  while (i < source.length) {
    if (source.startsWith('**', i)) {
      const end = source.indexOf('**', i + 2);
      if (end > i + 2) {
        nodes.push({ type: 'bold', children: parseInline(source.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    if (source[i] === '[') {
      const closeLabel = source.indexOf(']', i + 1);
      if (closeLabel > i + 1 && source[closeLabel + 1] === '(') {
        const closeHref = source.indexOf(')', closeLabel + 2);
        if (closeHref > closeLabel + 2) {
          const label = source.slice(i + 1, closeLabel);
          const href = source.slice(closeLabel + 2, closeHref).trim();
          if (isSafeTermsHref(href)) {
            nodes.push({ type: 'link', href, children: parseInline(label) });
            i = closeHref + 1;
            continue;
          }
        }
      }
    }

    pushText(source[i]);
    i += 1;
  }

  return nodes;
}

function headingLevel(line: string): 1 | 2 | 3 | null {
  const match = /^(#{1,3})\s+(.+)$/.exec(line);
  if (!match) return null;
  return match[1].length as 1 | 2 | 3;
}

function unorderedItem(line: string): string | null {
  const match = /^[-*]\s+(.+)$/.exec(line);
  return match ? match[1] : null;
}

function orderedItem(line: string): string | null {
  const match = /^\d+\.\s+(.+)$/.exec(line);
  return match ? match[1] : null;
}

export function parseTermsMarkdown(source: string): TermsBlock[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: TermsBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const level = headingLevel(line);
    if (level) {
      blocks.push({
        type: 'heading',
        level,
        children: parseInline(line.replace(/^#{1,3}\s+/, '')),
      });
      i += 1;
      continue;
    }

    const ul = unorderedItem(line);
    if (ul !== null) {
      const items: TermsInline[][] = [];
      while (i < lines.length) {
        const item = unorderedItem(lines[i]);
        if (item === null) break;
        items.push(parseInline(item));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    const firstOrdered = orderedItem(line);
    if (firstOrdered !== null) {
      let j = i;
      const items: string[] = [];
      while (j < lines.length) {
        const item = orderedItem(lines[j]);
        if (item === null) break;
        items.push(item);
        j += 1;
      }
      // A single "1. Introduction" line is plain numbered text in the existing terms.
      if (items.length >= 2) {
        blocks.push({ type: 'ol', items: items.map(parseInline) });
        i = j;
        continue;
      }
    }

    const paragraph: TermsInline[][] = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) break;
      if (headingLevel(current) || unorderedItem(current) !== null) break;
      const maybeOrdered = orderedItem(current);
      if (maybeOrdered !== null) {
        const nextOrdered = i + 1 < lines.length ? orderedItem(lines[i + 1]) : null;
        if (nextOrdered !== null && paragraph.length === 0) break;
      }
      paragraph.push(parseInline(current));
      i += 1;
    }
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', lines: paragraph });
  }

  return blocks;
}
