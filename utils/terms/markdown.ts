export type TermsInline =
  | { type: 'text'; value: string }
  | { type: 'bold'; children: TermsInline[] }
  | { type: 'italic'; children: TermsInline[] }
  | { type: 'link'; href: string; children: TermsInline[] };

export interface TermsListItem {
  children: TermsInline[];
  nested?: TermsList;
}

export interface TermsList {
  type: 'ul' | 'ol';
  start?: number;
  items: TermsListItem[];
}

export type TermsBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; children: TermsInline[] }
  | { type: 'paragraph'; lines: TermsInline[][] }
  | { type: 'hr' }
  | { type: 'blockquote'; blocks: TermsBlock[] }
  | TermsList;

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

function findClosing(source: string, marker: string, from: number): number {
  let i = from;
  while (i < source.length) {
    const at = source.indexOf(marker, i);
    if (at < 0) return -1;
    if (marker === '*' && source[at + 1] === '*') {
      i = at + 2;
      continue;
    }
    if (marker === '_' && source[at + 1] === '_') {
      i = at + 2;
      continue;
    }
    return at;
  }
  return -1;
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
    if (source.startsWith('***', i) || source.startsWith('___', i)) {
      const marker = source.startsWith('***', i) ? '***' : '___';
      const end = source.indexOf(marker, i + 3);
      if (end > i + 3) {
        nodes.push({
          type: 'bold',
          children: [{ type: 'italic', children: parseInline(source.slice(i + 3, end)) }],
        });
        i = end + 3;
        continue;
      }
    }

    if (source.startsWith('**', i) || source.startsWith('__', i)) {
      const marker = source.startsWith('**', i) ? '**' : '__';
      const end = source.indexOf(marker, i + 2);
      if (end > i + 2) {
        nodes.push({ type: 'bold', children: parseInline(source.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    if (source[i] === '*' || source[i] === '_') {
      const marker = source[i];
      const end = findClosing(source, marker, i + 1);
      if (end > i + 1 && source[i + 1] !== ' ' && source[end - 1] !== ' ') {
        nodes.push({ type: 'italic', children: parseInline(source.slice(i + 1, end)) });
        i = end + 1;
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

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 2;
    else break;
  }
  return n;
}

function headingMatch(line: string): { level: 1 | 2 | 3 | 4; text: string } | null {
  const match = /^(#{1,4})\s+(.+)$/.exec(line.trim());
  if (!match) return null;
  return { level: match[1].length as 1 | 2 | 3 | 4, text: match[2] };
}

function isHr(line: string): boolean {
  return /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function isQuote(line: string): boolean {
  return /^\s*>/.test(line);
}

function stripQuote(line: string): string {
  return line.replace(/^\s*>\s?/, '');
}

function unorderedMatch(line: string): { indent: number; text: string } | null {
  const match = /^(\s*)[-*+]\s+(.+)$/.exec(line);
  if (!match) return null;
  return { indent: indentOf(match[1]), text: match[2] };
}

function orderedMatch(line: string): { indent: number; start: number; text: string } | null {
  const match = /^(\s*)(\d+)\.\s+(.+)$/.exec(line);
  if (!match) return null;
  return { indent: indentOf(match[1]), start: Number(match[2]), text: match[3] };
}

function isBlockStart(line: string): boolean {
  return Boolean(
    !line.trim()
    || isHr(line)
    || headingMatch(line)
    || isQuote(line)
    || unorderedMatch(line)
    || orderedMatch(line),
  );
}

function parseList(lines: string[], startIndex: number, baseIndent: number): { list: TermsList; next: number } {
  const firstOrdered = orderedMatch(lines[startIndex]);
  const kind: 'ul' | 'ol' = firstOrdered && firstOrdered.indent === baseIndent ? 'ol' : 'ul';
  const list: TermsList = {
    type: kind,
    items: [],
    ...(kind === 'ol' ? { start: firstOrdered?.start ?? 1 } : {}),
  };
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      const next = lines[i + 1];
      if (!next) break;
      const nextUl = unorderedMatch(next);
      const nextOl = orderedMatch(next);
      const nextIndent = nextUl?.indent ?? nextOl?.indent;
      if (nextIndent == null || nextIndent < baseIndent) break;
      i += 1;
      continue;
    }

    const ul = unorderedMatch(line);
    const ol = orderedMatch(line);
    const marker = kind === 'ul' ? ul : ol;
    const other = kind === 'ul' ? ol : ul;

    if (marker && marker.indent === baseIndent) {
      const item: TermsListItem = { children: parseInline(marker.text) };
      i += 1;
      while (i < lines.length) {
        const cont = lines[i];
        if (!cont.trim()) break;
        const contUl = unorderedMatch(cont);
        const contOl = orderedMatch(cont);
        const contIndent = contUl?.indent ?? contOl?.indent ?? indentOf(cont);
        if ((contUl || contOl) && contIndent > baseIndent) {
          const nested = parseList(lines, i, contIndent);
          item.nested = nested.list;
          i = nested.next;
          continue;
        }
        if (!contUl && !contOl && indentOf(cont) > baseIndent && !headingMatch(cont) && !isHr(cont) && !isQuote(cont)) {
          item.children = [...item.children, { type: 'text', value: ' ' }, ...parseInline(cont.trim())];
          i += 1;
          continue;
        }
        break;
      }
      list.items.push(item);
      continue;
    }

    if ((ul || ol) && (marker?.indent ?? other?.indent ?? 0) > baseIndent && list.items.length > 0) {
      const nestedIndent = ul?.indent ?? ol?.indent ?? baseIndent + 2;
      const nested = parseList(lines, i, nestedIndent);
      list.items[list.items.length - 1].nested = nested.list;
      i = nested.next;
      continue;
    }

    break;
  }

  return { list, next: i };
}

function parseBlocks(lines: string[]): TermsBlock[] {
  const blocks: TermsBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (isHr(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const heading = headingMatch(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading.level, children: parseInline(heading.text) });
      i += 1;
      continue;
    }

    if (isQuote(line)) {
      const quoted: string[] = [];
      while (i < lines.length && (isQuote(lines[i]) || (quoted.length > 0 && lines[i].trim() && !isBlockStart(lines[i])))) {
        quoted.push(isQuote(lines[i]) ? stripQuote(lines[i]) : lines[i]);
        i += 1;
      }
      blocks.push({ type: 'blockquote', blocks: parseBlocks(quoted) });
      continue;
    }

    const ul = unorderedMatch(line);
    const ol = orderedMatch(line);
    if (ul || ol) {
      const indent = ul?.indent ?? ol?.indent ?? 0;
      if (ol && indent === 0) {
        let j = i;
        let count = 0;
        while (j < lines.length) {
          const item = orderedMatch(lines[j]);
          if (!item || item.indent !== 0) break;
          count += 1;
          j += 1;
        }
        // A single "1. Introduction" line stays plain text in the existing terms.
        if (count < 2) {
          blocks.push({ type: 'paragraph', lines: [parseInline(line.trim())] });
          i += 1;
          continue;
        }
      }
      const parsed = parseList(lines, i, indent);
      blocks.push(parsed.list);
      i = parsed.next;
      continue;
    }

    const paragraph: TermsInline[][] = [];
    while (i < lines.length) {
      const current = lines[i];
      if (!current.trim()) break;
      if (isHr(current) || headingMatch(current) || isQuote(current) || unorderedMatch(current)) break;
      const maybeOrdered = orderedMatch(current);
      if (maybeOrdered && maybeOrdered.indent === 0) {
        const nextOrdered = i + 1 < lines.length ? orderedMatch(lines[i + 1]) : null;
        if (nextOrdered && nextOrdered.indent === 0 && paragraph.length === 0) break;
      }
      paragraph.push(parseInline(current.trim() ? current : current));
      i += 1;
    }
    if (paragraph.length > 0) blocks.push({ type: 'paragraph', lines: paragraph });
  }

  return blocks;
}

export function parseTermsMarkdown(source: string): TermsBlock[] {
  return parseBlocks(source.replace(/\r\n/g, '\n').split('\n'));
}
