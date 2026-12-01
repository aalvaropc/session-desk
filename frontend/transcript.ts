import { Marked } from "marked";
import { normalizeLiteral } from "./search.js";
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

function* literalRanges(
  text: string,
  pattern: RegExp,
): Generator<[number, number]> {
  const offsets: number[] = [];
  const folded = normalizeLiteral(text, offsets);
  let range: [number, number] | undefined;
  for (const match of folded.matchAll(pattern)) {
    const found = match.index ?? 0;
    const from = found + match[0].length;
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

export function searchExcerpt(text: string, pattern: RegExp): string {
  const flattened = text.trim().replace(/\s+/g, " ");
  const first = literalRanges(flattened, pattern).next().value;
  if (!first) return flattened.slice(0, 180);
  const start = Math.max(0, first[0] - 14);
  const end = Math.min(flattened.length, first[1] + 75);
  return (
    (start ? "…" : "") +
    flattened.slice(start, end) +
    (end < flattened.length ? "…" : "")
  );
}

export function markedSource(text: string, pattern?: RegExp): string {
  if (!pattern) return esc(text);
  const parts: string[] = [];
  let offset = 0;
  for (const [start, end] of literalRanges(text, pattern)) {
    parts.push(
      esc(text.slice(offset, start)),
      `<mark>${esc(text.slice(start, end))}</mark>`,
    );
    offset = end;
  }
  return parts.join("") + esc(text.slice(offset));
}

export function transcriptMarkdown(text: string, pattern?: RegExp): string {
  const plain = () =>
    `<pre class="message-source-text">${markedSource(text, pattern)}</pre>`;
  // Keep rendering bounded for messages that contain large logs or generated data.
  if (text.length > 100_000) return plain();
  let html: string;
  try {
    html = markdown.parse(text, { async: false });
  } catch {
    return plain();
  }
  if (!pattern) return html;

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
  const matches = literalRanges(rendered, pattern);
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
