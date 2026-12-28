import assert from "node:assert/strict";
import test from "node:test";
import { renderAnnotation } from "../src/modules/markdown";
import { formatMarkdown } from "../src/modules/formatting";

test("native script and underline markers survive preview and clear formatting", () => {
  const source = "<u>H<sub>2</sub>O</u> and x<sup>2</sup>";
  assert.match(
    renderAnnotation(source),
    /<u>H<sub>2<\/sub>O<\/u> and x<sup>2<\/sup>/,
  );
  assert.equal(
    formatMarkdown(source, 0, source.length, "clear").replacement,
    "H2O and x2",
  );
  assert.deepEqual(formatMarkdown("x<sup>2</sup>", 6, 7, "clear"), {
    start: 1,
    end: 13,
    replacement: "2",
  });
});

test("color syntax only permits a hex color or highlight", () => {
  const color = formatMarkdown(
    "重点",
    0,
    2,
    "highlight",
    "#ffd400",
  ).replacement;
  assert.match(
    renderAnnotation(color),
    /<span style="background-color:#ffd400">重点<\/span>/,
  );
  assert.doesNotMatch(
    renderAnnotation('<span style="color:#ff0000;position:fixed">test</span>'),
    /<span style=/,
  );
  assert.doesNotMatch(
    renderAnnotation('<span style="color:#ff0000"><img src=x></span>'),
    /<img/,
  );
});

test("toolbar wraps a selection inside an existing blank and can remove the formatting", () => {
  const source = "这是{{重点}}";
  const edit = formatMarkdown(source, 4, 6, "bold");
  const formatted =
    source.slice(0, edit.start) + edit.replacement + source.slice(edit.end);
  assert.match(
    renderAnnotation(formatted),
    /class="cloze"><strong>重点<\/strong>/,
  );
  assert.deepEqual(formatMarkdown(formatted, 6, 8, "bold"), {
    start: 4,
    end: 10,
    replacement: "重点",
  });
});

test("block formatting uses whole selected lines and leaves the next line alone", () => {
  const text = "第一行\n第二行\n第三行";
  assert.deepEqual(formatMarkdown(text, 1, 8, "numbers"), {
    start: 0,
    end: 7,
    replacement: "1. 第一行\n2. 第二行",
  });
  assert.equal(formatMarkdown("# 标题", 2, 4, "h2").replacement, "## 标题");
});

test("multiple blanks are separate and their answers are escaped", () => {
  const html = renderAnnotation(
    "这是{{重点}}和{{<img src=x onerror=alert(1)>}}",
  );
  assert.equal(html.match(/class="cloze"/g)?.length, 2);
  assert.match(html, /<span class="cloze">重点<\/span>/);
  assert.doesNotMatch(html, /<img/);
});

test("code, escaped markers, unfinished blanks and math braces stay literal", () => {
  const source = "\x60{{code}}\x60 \\{{escaped}} $x^{{2}}$ {{unfinished";
  const html = renderAnnotation(source);
  assert.doesNotMatch(html, /class="cloze"/);
  assert.match(html, /<code>{{code}}<\/code>/);
  assert.match(html, /class="katex"/);
  assert.match(html, /{{unfinished/);
});

test("Markdown and Zotero formatting coexist with inline and display math", () => {
  const html = renderAnnotation(
    "**波长** $\\lambda=c/f$ <sub>2</sub>\n\n$$\\frac{a}{b}$$",
  );
  assert.match(html, /<strong>波长<\/strong>/);
  assert.match(html, /<sub>2<\/sub>/);
  assert.match(html, /class="katex-display"/);
  assert.match(html, /<mfrac>/);
});

test("invalid math remains visible and untrusted tags and links stay inert", () => {
  const html = renderAnnotation(
    "$\\invalid$ <script>alert(1)</script> [link](javascript:alert(1))",
  );
  assert.match(html, /\$\\invalid\$/);
  assert.doesNotMatch(html, /<script|href=/);
});
