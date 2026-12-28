export const formats = {
  bold: "B",
  italic: "I",
  underline: "U",
  strike: "S",
  sub: "x₂",
  sup: "x²",
  clear: "Tₓ",
  cloze: "{{…}}",
  color: "A",
  highlight: "▰",
  paragraph: "¶",
  h1: "H1",
  h2: "H2",
  h3: "H3",
  quote: "❞",
  bullets: "☷",
  numbers: "1.",
  code: "</>",
  mono: "𝚃",
  link: "↗",
  math: "∑",
  displaymath: "∫",
  left: "≡",
  center: "≡",
  right: "≡",
  outdent: "⇤",
  indent: "⇥",
} as const;
export type Format = keyof typeof formats;

export const palettes = {
  color: [
    "#ff2020",
    "#ff7700",
    "#ffcb00",
    "#4eb31c",
    "#7953e3",
    "#eb52f7",
    "#05a2ef",
    "#7e8386",
  ],
  highlight: [
    "#ff6666",
    "#f19837",
    "#ffd400",
    "#5fb236",
    "#a28ae5",
    "#e56eee",
    "#2ea8e5",
    "#aaaaaa",
  ],
};

const inline = {
  bold: "**",
  italic: "*",
  underline: "<u>",
  sub: "<sub>",
  sup: "<sup>",
  strike: "~~",
  code: "`",
  math: "$",
  cloze: "{{",
};
const blocks = {
  h1: "# ",
  h2: "## ",
  h3: "### ",
  quote: "> ",
  bullets: "- ",
  numbers: "1. ",
};

export function formatMarkdown(
  text: string,
  start: number,
  end: number,
  format: Format,
  option = "",
) {
  const selected = text.slice(start, end);
  if (format === "link") {
    return { start, end, replacement: `[${selected}](${option})` };
  }
  if (format === "mono" || format === "displaymath") {
    const fence = format === "mono" ? "```" : "$$";
    const before = start && text[start - 1] !== "\n" ? "\n\n" : "";
    const after = end < text.length && text[end] !== "\n" ? "\n\n" : "";
    return {
      start,
      end,
      replacement: `${before}${fence}\n${selected}\n${fence}${after}`,
    };
  }
  if (format === "color" || format === "highlight") {
    const prop = format === "color" ? "color" : "background-color";
    const existing = text
      .slice(0, start)
      .match(/<span style="(color|background-color):#[0-9a-f]{6}">$/i);
    if (existing?.[1] === prop && text.startsWith("</span>", end)) {
      start -= existing[0].length;
      end += "</span>".length;
    }
    const replacement = option
      ? `<span style="${prop}:${option}">${selected}</span>`
      : selected;
    return { start, end, replacement };
  }
  if (format === "clear") {
    // Preserve cloze and math delimiters when clearing typographic marks.
    const wrappers =
      /(?:\*\*|~~|\*|`|<(?:b|i|u|sub|sup)>|<span style="(?:color|background-color):#[0-9a-f]{6}">)$/i;
    let prefix = text.slice(0, start).match(wrappers)?.[0];
    while (prefix) {
      const suffix = prefix.startsWith("<span")
        ? "</span>"
        : prefix.replace(/^</, "</");
      if (!text.startsWith(suffix, end)) break;
      start -= prefix.length;
      end += suffix.length;
      prefix = text.slice(0, start).match(wrappers)?.[0];
    }
    const replacement = selected
      .replace(
        /<\/?(?:b|i|u|sub|sup|span)>|<span style="(?:color|background-color):#[0-9a-f]{6}">/gi,
        "",
      )
      .replace(/(\*\*|~~|\*|`)(.+?)\1/g, "$2")
      .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi, "$1");
    return { start, end, replacement };
  }
  if (format in inline) {
    const left = inline[format as keyof typeof inline];
    const right = format === "cloze" ? "}}" : left.replace(/^</, "</");
    if (
      text.slice(start - left.length, start) === left &&
      text.slice(end, end + right.length) === right
    ) {
      return {
        start: start - left.length,
        end: end + right.length,
        replacement: text.slice(start, end),
      };
    }
    return { start, end, replacement: left + text.slice(start, end) + right };
  }
  // Block commands apply to whole lines even when the selection starts mid-line.
  start = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  const next = text.indexOf("\n", end - 1);
  end = next < 0 ? text.length : next;
  const lines = text.slice(start, end).split("\n");
  if (format === "paragraph" || format === "indent" || format === "outdent") {
    const replacement = lines
      .map((line) => {
        if (format === "indent") return line ? "  " + line : line;
        if (format === "outdent") return line.replace(/^(?:\t| {1,2})/, "");
        return line.replace(/^(?:#{1,6}|>|[-*+]|\d+\.)\s+/, "");
      })
      .join("\n");
    return { start, end, replacement };
  }
  const prefix = blocks[format as keyof typeof blocks];
  const marker = format === "numbers" ? /^\d+\. / : new RegExp("^" + prefix);
  const remove = lines.every((line) => !line || marker.test(line));
  const replacement = lines
    .map((line, i) => {
      if (!line) return line;
      if (remove) return line.replace(marker, "");
      const value = format.startsWith("h")
        ? line.replace(/^#{1,6} /, "")
        : line.replace(marker, "");
      return (format === "numbers" ? `${i + 1}. ` : prefix) + value;
    })
    .join("\n");
  return { start, end, replacement };
}
