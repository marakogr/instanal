import { type ReactNode } from 'react';

// Deliberately tiny and safe: the provider answer is untrusted, so no HTML is
// interpreted. Only headings, lists, quotes, emphasis, code and http(s) links.
const TOKEN =
  /`([^`\n]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*([^*\n]+)\*/g;

function inline(text: string, key: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(TOKEN)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const id = `${key}-${index++}`;
    if (match[1] !== undefined) {
      nodes.push(<code key={id}>{match[1]}</code>);
    } else if (match[2] !== undefined) {
      nodes.push(<strong key={id}>{match[2]}</strong>);
    } else if (match[3] !== undefined && match[4] !== undefined) {
      nodes.push(
        <a key={id} href={match[4]} target="_blank" rel="noreferrer noopener">
          {match[3]}
        </a>,
      );
    } else if (match[5] !== undefined) {
      nodes.push(<em key={id}>{match[5]}</em>);
    }
    last = start + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function render(lines: string[]): ReactNode[] {
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const fence = /^```/.test(line.trim());
    if (fence) {
      const code: string[] = [];
      index += 1;
      while (
        index < lines.length &&
        !/^```/.test((lines[index] ?? '').trim())
      ) {
        code.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      blocks.push(
        <pre key={`b${key++}`}>
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const content = inline(heading[2] ?? '', `h${key}`);
      if (level === 1) blocks.push(<h3 key={`b${key++}`}>{content}</h3>);
      else if (level === 2) blocks.push(<h4 key={`b${key++}`}>{content}</h4>);
      else blocks.push(<h5 key={`b${key++}`}>{content}</h5>);
      index += 1;
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      blocks.push(<hr key={`b${key++}`} />);
      index += 1;
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      const parts: string[] = [quote[1] ?? ''];
      index += 1;
      while (index < lines.length && /^>\s?/.test(lines[index] ?? '')) {
        parts.push((lines[index] ?? '').replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push(
        <blockquote key={`b${key++}`}>
          {inline(parts.join(' '), `q${key}`)}
        </blockquote>,
      );
      continue;
    }
    const listItem = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (listItem) {
      const ordered = /\d/.test(listItem[1] ?? '');
      const items: string[] = [listItem[2] ?? ''];
      index += 1;
      while (index < lines.length) {
        const next = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(lines[index] ?? '');
        if (!next || /\d/.test(next[1] ?? '') !== ordered) break;
        items.push(next[2] ?? '');
        index += 1;
      }
      const content = items.map((item, itemIndex) => (
        <li key={`li${key}-${itemIndex}`}>
          {inline(item, `li${key}-${itemIndex}`)}
        </li>
      ));
      blocks.push(
        ordered ? (
          <ol key={`b${key++}`}>{content}</ol>
        ) : (
          <ul key={`b${key++}`}>{content}</ul>
        ),
      );
      continue;
    }
    const paragraph: string[] = [line];
    index += 1;
    while (index < lines.length) {
      const next = lines[index] ?? '';
      if (
        !next.trim() ||
        /^(#{1,3})\s+/.test(next) ||
        /^```/.test(next.trim()) ||
        /^>\s?/.test(next) ||
        /^\s*([-*]|\d+\.)\s+/.test(next)
      )
        break;
      paragraph.push(next);
      index += 1;
    }
    blocks.push(
      <p key={`b${key++}`}>{inline(paragraph.join(' '), `p${key}`)}</p>,
    );
  }
  return blocks;
}

export function MarkdownLite({ text }: { text: string }) {
  return <div className="markdown">{render(text.split(/\r?\n/))}</div>;
}
