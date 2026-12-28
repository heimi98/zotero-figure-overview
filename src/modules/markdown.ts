import MarkdownIt from "markdown-it";
import katex from "katex";

const markdown = new MarkdownIt({ breaks: true, html: false });
const escape = markdown.utils.escapeHtml;
export const isWebLink = (url: string) => /^https?:\/\/[^\s]+$/i.test(url);
markdown.validateLink = isWebLink;
markdown.renderer.rules.image = (tokens, index) =>
  escape(tokens[index].content);

export function renderMath(source: string, displayMode: boolean) {
  try {
    return katex.renderToString(source, {
      displayMode,
      trust: false,
      maxExpand: 500,
      maxSize: 20,
      strict: "ignore",
    });
  } catch {
    const delimiter = displayMode ? "$$" : "$";
    return escape(delimiter + source + delimiter);
  }
}

// Code spans, fenced code and escaped delimiters are consumed by Markdown first.
markdown.inline.ruler.before("escape", "annotation", (state, silent) => {
  const { src, pos, posMax } = state;
  const marker = src[pos];
  if (marker === "<") {
    // Zotero stores these exact tags in formatted excerpts.
    const match = /^<\/?(?:b|i|sup|sub|u)>/i.exec(src.slice(pos, posMax));
    const color =
      /^<span style="(color|background-color):([#][0-9a-f]{6})">/i.exec(
        src.slice(pos, posMax),
      );
    if (color) {
      const stop = src.indexOf("</span>", pos + color[0].length);
      if (stop < 0 || stop >= posMax) return false;
      if (!silent) {
        const token = state.push("color", "", 0);
        token.meta = { property: color[1], value: color[2] };
        token.content = src.slice(pos + color[0].length, stop);
      }
      state.pos = stop + 7;
      return true;
    }
    if (!match) return false;
    if (!silent) state.push("html_inline", "", 0).content = match[0];
    state.pos += match[0].length;
    return true;
  }
  if (marker !== "$" && !src.startsWith("{{", pos)) return false;
  const cloze = marker === "{";
  const display = !cloze && src.startsWith("$$", pos);
  const end = cloze ? "}}" : display ? "$$" : "$";
  const start = pos + end.length;
  if (!cloze && !display && /\s/.test(src[start])) return false;
  for (let cursor = start; cursor < posMax; cursor++) {
    if (src[cursor] === "\\") {
      cursor++;
      continue;
    }
    if (src[cursor] === "\n" && !display) return false;
    if (!src.startsWith(end, cursor)) continue;
    const content = src.slice(start, cursor);
    if (!content.trim() || (!cloze && !display && /\s$/.test(content))) {
      return false;
    }
    if (!silent) {
      const token = state.push(cloze ? "cloze" : "math", "", 0);
      token.content = content;
      token.block = display;
    }
    state.pos = cursor + end.length;
    return true;
  }
  return false;
});

markdown.renderer.rules.math = (tokens, index) => {
  const token = tokens[index];
  return renderMath(token.content, token.block);
};
markdown.renderer.rules.color = (tokens, index) => {
  const { content, meta } = tokens[index];
  const inner = content.includes("<span")
    ? escape(content)
    : markdown.renderInline(content);
  return `<span style="${meta.property}:${meta.value}">${inner}</span>`;
};
markdown.renderer.rules.cloze = (tokens, index) => {
  const source = tokens[index].content;
  const answer = source.includes("{{")
    ? escape(source)
    : markdown.renderInline(source);
  return '<span class="cloze">' + answer + "</span>";
};

export function renderAnnotation(source: string) {
  return markdown.render(source);
}
