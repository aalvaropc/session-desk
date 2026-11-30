import { Marked } from "marked";
import { escapeHTML as esc } from "./state.js";

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => esc(text),
    image: ({ text }) => esc(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      try {
        const url = new URL(href);
        if (url.protocol === "https:" || url.protocol === "http:")
          return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      } catch {
        // Paths in a transcript belong to its source workspace.
      }
      return label;
    },
  },
});

function foldCharacter(character: string): string {
  // Python's casefold keeps dotless i and folds Cherokee to uppercase.
  if (character === "ı") return character;
  if (character === "ẞ") return "ss";
  const upper = character.toUpperCase();
  return /[\u13a0-\u13ff\uab70-\uabbf]/u.test(character)
    ? upper
    : upper.toLowerCase();
}

export function normalizeLiteral(text: string, offsets?: number[]): string {
  let folded = "";
  let offset = 0;
  let gap: number | undefined;
  for (const character of text) {
    const start = offset;
    offset += character.length;
    if (/[\p{White_Space}\u001c-\u001f]/u.test(character)) {
      if (folded) gap ??= start;
      continue;
    }
    if (gap !== undefined) {
      offsets?.push(gap);
      folded += " ";
      gap = undefined;
    }
    const value = foldCharacter(character);
    for (let i = 0; offsets && i < value.length; i++) offsets.push(start);
    folded += value;
  }
  return folded;
}

function* literalRanges(
  text: string,
  needle: string,
): Generator<[number, number]> {
  if (!needle) return;
  const offsets: number[] = [];
  const folded = normalizeLiteral(text, offsets);
  let range: [number, number] | undefined;
  let from = 0;
  for (
    let found = folded.indexOf(needle, from);
    found >= 0;
    found = folded.indexOf(needle, from)
  ) {
    from = found + needle.length;
    const start = offsets[found];
    const last = offsets[from - 1];
    const end = last + ((text.codePointAt(last) ?? 0) > 0xffff ? 2 : 1);
    if (range && start < range[1]) range[1] = end;
    else {
      if (range) yield range;
      range = [start, end];
    }
  }
  if (range) yield range;
}

export function markedSource(text: string, needle: string): string {
  if (!needle) return esc(text);
  const parts: string[] = [];
  let offset = 0;
  for (const [start, end] of literalRanges(text, needle)) {
    parts.push(
      esc(text.slice(offset, start)),
      `<mark>${esc(text.slice(start, end))}</mark>`,
    );
    offset = end;
  }
  return parts.join("") + esc(text.slice(offset));
}

export function transcriptMarkdown(text: string, needle: string): string {
  const plain = () =>
    `<pre class="message-source-text">${markedSource(text, needle)}</pre>`;
  // Keep rendering bounded for messages that contain large logs or generated data.
  if (text.length > 100_000) return plain();
  let html: string;
  try {
    html = markdown.parse(text, { async: false });
  } catch {
    return plain();
  }
  if (!needle) return html;

  // Match rendered text while leaving Markdown elements and link attributes intact.
  const template = document.createElement("template");
  template.innerHTML = html;
  const walker = document.createTreeWalker(
    template.content,
    NodeFilter.SHOW_TEXT,
  );
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const rendered = nodes.map((node) => node.data).join("");
  const matches = literalRanges(rendered, needle);
  let match = matches.next().value;
  let offset = 0;
  for (const node of nodes) {
    if (!match) break;
    const end = offset + node.length;
    if (match[0] < end) {
      const fragment = document.createDocumentFragment();
      let start = offset;
      while (match && match[0] < end) {
        const hitStart = Math.max(start, match[0]);
        const hitEnd = match[1];
        fragment.append(rendered.slice(start, hitStart));
        const mark = document.createElement("mark");
        mark.textContent = rendered.slice(hitStart, Math.min(end, hitEnd));
        fragment.append(mark);
        start = Math.min(end, hitEnd);
        if (hitEnd > end) break;
        match = matches.next().value;
      }
      fragment.append(rendered.slice(start, end));
      node.replaceWith(fragment);
    }
    offset = end;
  }
  return template.innerHTML;
}
