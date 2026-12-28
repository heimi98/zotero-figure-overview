import { getString } from "../utils/locale";
import { formats, formatMarkdown, palettes, type Format } from "./formatting";
import { isWebLink } from "./markdown";

const html = "http://www.w3.org/1999/xhtml";
const readerComment = ".comment .content[contenteditable='true']";
const commands = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strike: "strikeThrough",
  sub: "subscript",
  sup: "superscript",
  clear: "removeFormat",
} as const;
const inlineTags = {
  bold: "b",
  italic: "i",
  underline: "u",
  strike: "s",
  sub: "sub",
  sup: "sup",
} as const;

// Gecko can accept a format command in a XUL window without changing the
// selection. Apply marks directly when the selection is in a single text node.
function formatInline(range: Range, format: keyof typeof commands) {
  const text = range.startContainer;
  if (text !== range.endContainer || text.nodeType !== 3) return false;
  const parent = text.parentElement!;
  const full = parent.textContent === range.toString();
  const tag = parent.localName;
  if (format === "clear") {
    if (!full) return false;
    let wrapper = parent;
    while (
      wrapper &&
      wrapper.textContent === text.textContent &&
      wrapper.matches(
        "b,strong,i,em,u,del,s,strike,sub,sup,code,a,span[style]",
      ) &&
      !wrapper.hasAttribute("data-annotation")
    ) {
      const outer = wrapper.parentElement!;
      wrapper.replaceWith(...(Array.from(wrapper.childNodes) as Node[]));
      wrapper = outer;
    }
    range.selectNodeContents(text);
    return true;
  }
  const wanted = inlineTags[format];
  if (
    full &&
    (tag === wanted ||
      ((tag === "sup" || tag === "sub") &&
        (wanted === "sup" || wanted === "sub")))
  ) {
    parent.replaceWith(text);
    range.selectNodeContents(text);
    if (tag === wanted) return true;
  }
  const node = text.ownerDocument!.createElementNS(html, wanted);
  range.surroundContents(node);
  range.selectNodeContents(node);
  return true;
}

// Replacing a selection across blocks can remove the surrounding rich text
// structure. Keep embedded Zotero objects out of formatting commands.
function canFormatNote(input: HTMLElement, range: Range) {
  if (!input.contains(range.commonAncestorContainer)) return false;
  const embedded = input.querySelectorAll(
    'img, [contenteditable="false"], .math',
  );
  return !(Array.from(embedded) as Element[]).some((node) =>
    range.intersectsNode(node),
  );
}

// Gecko can report success for formatBlock in XUL without changing the block.
// Move the original children so that links and inline formatting survive.
function formatBlocks(input: HTMLElement, range: Range, tag: string) {
  const blocks = (
    Array.from(
      input.querySelectorAll(
        "p, h1, h2, h3, h4, h5, h6, pre, blockquote:not(:has(p))",
      ),
    ) as HTMLElement[]
  ).filter((block) => range.intersectsNode(block));
  if (!blocks.length) return false;
  if (["left", "center", "right", "indent", "outdent"].includes(tag)) {
    for (const block of blocks) {
      if (tag === "indent" || tag === "outdent") {
        const current = Number(block.dataset.indent) || 0;
        const level = Math.max(
          0,
          Math.min(10, current + (tag === "indent" ? 1 : -1)),
        );
        if (level) block.dataset.indent = String(level);
        else block.removeAttribute("data-indent");
        block.style.paddingInlineStart = level ? `${level * 40}px` : "";
      } else {
        block.style.textAlign = tag;
      }
    }
    return true;
  }
  const list = tag === "ul" || tag === "ol";
  if (list) {
    const first = blocks[0];
    if (
      !blocks.every(
        (block, index) =>
          block.localName === "p" &&
          (!index || blocks[index - 1].nextElementSibling === block),
      )
    )
      return false;
    const container = input.ownerDocument!.createElementNS(html, tag);
    first.before(container);
    for (const block of blocks) {
      const item = input.ownerDocument!.createElementNS(html, "li");
      for (const attr of Array.from(block.attributes) as Attr[]) {
        item.setAttribute(attr.name, attr.value);
      }
      while (block.firstChild) item.appendChild(block.firstChild);
      container.appendChild(item);
      block.remove();
    }
    range.selectNodeContents(container);
    return true;
  }
  const remove = blocks.every((block) => block.localName === tag);
  for (const block of blocks) {
    const replacement = input.ownerDocument!.createElementNS(
      html,
      remove ? "p" : tag,
    );
    for (const attr of Array.from(block.attributes) as Attr[]) {
      replacement.setAttribute(attr.name, attr.value);
    }
    if (tag === "p") {
      replacement.removeAttribute("style");
      replacement.removeAttribute("data-indent");
    }
    while (block.firstChild) replacement.appendChild(block.firstChild);
    block.replaceWith(replacement);
    if (block === blocks[blocks.length - 1])
      range.selectNodeContents(replacement);
  }
  return true;
}

// Textareas have no DOM range. Mirror the text up to the selection endpoint
// using the same wrapping and scroll offset as the real input.
function textareaPosition(input: HTMLTextAreaElement, win: Window) {
  const doc = win.document;
  const mirror = doc.createElementNS(html, "div") as HTMLElement;
  const style = win.getComputedStyle(input)!;
  const box = input.getBoundingClientRect();
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    boxSizing: "border-box",
    font: style.font,
    lineHeight: style.lineHeight,
    padding: style.padding,
    letterSpacing: style.letterSpacing,
    border: style.border,
    width: `${input.clientWidth + 2}px`,
    left: `${box.left}px`,
    top: `${box.top - input.scrollTop}px`,
  });
  const end =
    (input.selectionDirection === "backward"
      ? input.selectionStart
      : input.selectionEnd) ?? 0;
  const marker = doc.createElementNS(html, "span");
  marker.textContent = input.value.slice(end, end + 1) || "\u200b";
  mirror.append(input.value.slice(0, end), marker);
  doc.documentElement!.append(mirror);
  const rect = marker.getBoundingClientRect();
  mirror.remove();
  return rect;
}

export class FormatToolbar {
  private readonly bar: HTMLElement;
  private readonly extra: HTMLElement;
  private readonly palette: HTMLElement;
  private readonly more: HTMLButtonElement;
  private input?: HTMLElement;
  private anchor?: DOMRect;
  private selectionRange?: Range;

  constructor(private readonly win: Window) {
    const doc = win.document;
    this.bar = doc.createElementNS(html, "div") as HTMLElement;
    this.bar.className = "format-toolbar";
    this.bar.hidden = true;
    this.bar.setAttribute("role", "toolbar");
    const basic = doc.createElementNS(html, "div") as HTMLElement;
    this.extra = doc.createElementNS(html, "div") as HTMLElement;
    this.extra.className = "format-extra";
    this.extra.hidden = true;
    this.palette = doc.createElementNS(html, "div") as HTMLElement;
    this.palette.className = "format-palette";
    this.palette.hidden = true;
    for (const format of Object.keys(formats) as Format[]) {
      const button = this.button(
        formats[format],
        getString(`format-${format}`),
      );
      button.dataset.format = format;
      button.addEventListener("click", () => {
        if (format === "color" || format === "highlight")
          this.showPalette(format);
        else this.apply(format);
      });
      if (
        [
          "bold",
          "italic",
          "underline",
          "strike",
          "sub",
          "sup",
          "clear",
          "cloze",
        ].includes(format)
      )
        basic.append(button);
      else this.extra.append(button);
    }
    this.more = this.button("⋯", getString("format-more"));
    this.more.addEventListener("click", () => {
      this.extra.hidden = !this.extra.hidden;
      this.palette.hidden = true;
      this.more.setAttribute("aria-expanded", String(!this.extra.hidden));
      this.place();
      this.restoreSelection();
    });
    basic.append(this.more);
    this.bar.append(basic, this.extra, this.palette);
    doc.documentElement!.append(this.bar);
    doc.addEventListener("selectionchange", this.position);
    doc.addEventListener("select", this.position, true);
    doc.addEventListener("mouseup", this.position);
    doc.addEventListener("keyup", this.position);
    doc.addEventListener("scroll", this.position, true);
    doc.addEventListener("focusin", this.position);
    doc.addEventListener("focusout", this.focusOut);
    doc.addEventListener("keydown", this.keydown, true);
    win.addEventListener("resize", this.position);
  }

  private button(text: string, title: string) {
    const button = this.win.document.createElementNS(
      html,
      "button",
    ) as HTMLButtonElement;
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", title);
    button.textContent = text;
    button.addEventListener("mousedown", (event) => event.preventDefault());
    return button;
  }

  private showPalette(format: "color" | "highlight") {
    this.palette.replaceChildren();
    for (const color of ["", ...palettes[format]]) {
      const button = this.button(
        color ? "" : "×",
        color
          ? `${getString(`format-${format}`)} ${color}`
          : getString("format-remove-color"),
      );
      if (color) button.style.setProperty("--swatch", color);
      button.addEventListener("click", () => this.apply(format, color));
      this.palette.append(button);
    }
    this.palette.hidden = false;
    this.place();
    this.restoreSelection();
  }

  private restoreSelection() {
    const selection = this.win.getSelection();
    if (
      !selection ||
      !this.selectionRange ||
      !this.input?.contains(this.selectionRange.commonAncestorContainer)
    )
      return;
    selection.removeAllRanges();
    selection.addRange(this.selectionRange);
  }

  private focusOut = (event: Event) => {
    if (event.target === this.input) this.hide();
  };

  private keydown = (event: Event) => {
    const key = event as KeyboardEvent;
    if (key.key === "Escape") this.hide();
    if (
      this.bar.hidden ||
      !(key.ctrlKey || key.metaKey) ||
      key.altKey ||
      key.shiftKey
    )
      return;
    const format = { b: "bold", i: "italic", u: "underline" }[
      key.key.toLowerCase()
    ];
    if (!format) return;
    key.preventDefault();
    key.stopPropagation();
    this.apply(format as Format);
  };

  private position = () => {
    const input = this.win.document.activeElement as HTMLElement | null;
    this.bar.hidden = true;
    if (
      !input?.isConnected ||
      input.hidden ||
      !input.closest(
        ".overview-card, .zfo-editor, .annotation-popup, #annotationsView",
      )
    )
      return;
    let rect: DOMRect | undefined;
    let selectionRange: Range | undefined;
    const isNote = input.classList.contains("note-editor");
    let inline = true;
    if (input.localName === "textarea") {
      const field = input as HTMLTextAreaElement;
      if (field.selectionStart !== field.selectionEnd) {
        inline = !field.value
          .slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
          .includes("\n");
        rect = textareaPosition(field, this.win);
      }
    } else if (isNote || input.matches(readerComment)) {
      const selection = this.win.getSelection();
      if (
        selection?.rangeCount &&
        !selection.isCollapsed &&
        input.contains(selection.anchorNode) &&
        input.contains(selection.focusNode)
      ) {
        const range = selection.getRangeAt(0);
        if (isNote && !canFormatNote(input, range)) return;
        selectionRange = range.cloneRange();
        inline =
          !selection.toString().includes("\n") &&
          (!isNote ||
            (range.startContainer === range.endContainer &&
              range.startContainer.nodeType === 3));
        const rectangles = range.getClientRects();
        rect =
          rectangles?.item(rectangles.length - 1) ??
          range.getBoundingClientRect();
      }
    }
    if (
      !rect ||
      !rect.height ||
      rect.bottom < 0 ||
      rect.top > this.win.innerHeight
    )
      return;
    if (this.input !== input) this.hide();
    this.input = input;
    this.selectionRange = selectionRange;
    this.extra.classList.toggle("text-formats", !isNote);
    const blockMath = this.extra.querySelector(
      '[data-format="displaymath"]',
    ) as HTMLButtonElement;
    if (isNote && selectionRange) {
      const block =
        selectionRange.startContainer.parentElement?.closest(
          "p, h1, h2, h3, pre",
        );
      blockMath.disabled =
        !block || block.textContent !== selectionRange.toString();
      blockMath.title = getString(
        blockMath.disabled ? "format-select-paragraph" : "format-displaymath",
      );
    } else {
      blockMath.disabled = false;
      blockMath.title = getString("format-displaymath");
    }
    blockMath.setAttribute("aria-label", blockMath.title);
    for (const button of Array.from(
      this.bar.querySelectorAll(
        '[data-format="code"], [data-format="math"], [data-format="cloze"], [data-format="sup"], [data-format="sub"], [data-format="color"], [data-format="highlight"]',
      ),
    ) as HTMLButtonElement[]) {
      button.disabled = !inline;
    }
    this.bar.hidden = false;
    this.anchor = rect;
    this.place();
  };

  private place() {
    const rect = this.anchor;
    if (!rect) return;
    const width = this.bar.offsetWidth;
    const height = this.bar.offsetHeight;
    const left = Math.min(
      this.win.innerWidth - width - 8,
      Math.max(8, rect.left - width / 2),
    );
    const top = rect.top > height + 8 ? rect.top - height - 6 : rect.bottom + 6;
    this.bar.style.left = `${left}px`;
    this.bar.style.top = `${Math.min(top, this.win.innerHeight - height - 8)}px`;
  }

  private apply(format: Format, option = "") {
    const input = this.input;
    if (!input?.isConnected || input.hidden) return;
    if (format === "link") {
      option =
        this.win.prompt(getString("format-url"), "https://")?.trim() || "";
      if (!isWebLink(option)) return;
    }
    if (input.localName === "textarea") {
      const field = input as HTMLTextAreaElement;
      const edit = formatMarkdown(
        field.value,
        field.selectionStart ?? 0,
        field.selectionEnd ?? 0,
        format,
        option,
      );
      field.setRangeText(edit.replacement, edit.start, edit.end, "end");
    } else {
      this.restoreSelection();
      if (input.matches(readerComment)) {
        // The reader owns its popup editor. Let its input handler persist the
        // replacement and keep the native undo stack and surrounding markup.
        const selection = this.win.getSelection();
        const text = selection?.toString();
        if (!selection || !text) return;
        const edit = formatMarkdown(text, 0, text.length, format, option);
        const doc = this.win.document;
        if (!doc.execCommand("insertText", false, edit.replacement)) {
          // Gecko can reject editing commands when the reader is in the background.
          const range = selection.getRangeAt(0);
          range.deleteContents();
          range.insertNode(doc.createTextNode(edit.replacement));
          selection.collapseToEnd();
          input.dispatchEvent(new this.win.Event("input", { bubbles: true }));
        }
        this.hide();
        return;
      }
      if (!this.formatNote(input, format, option)) return;
    }
    input.dispatchEvent(new this.win.Event("input", { bubbles: true }));
    this.hide();
  }

  private formatNote(input: HTMLElement, format: Format, option: string) {
    const doc = this.win.document;
    const selection = this.win.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!canFormatNote(input, range)) return;
    if (format in commands) {
      const command = format as keyof typeof commands;
      if (!formatInline(range, command)) doc.execCommand(commands[command]);
    } else if (format === "bullets" || format === "numbers") {
      const ordered = format === "numbers";
      if (!formatBlocks(input, range, ordered ? "ol" : "ul"))
        doc.execCommand(ordered ? "insertOrderedList" : "insertUnorderedList");
    } else if (format === "link") {
      doc.execCommand("createLink", false, option);
    } else if (format === "color" || format === "highlight") {
      const property = format === "color" ? "color" : "background-color";
      const parent = range.startContainer.parentElement as HTMLElement | null;
      if (
        parent?.localName === "span" &&
        parent.textContent === range.toString() &&
        parent.style.getPropertyValue(property)
      ) {
        parent.style.setProperty(property, option);
      } else if (option) {
        const node = doc.createElementNS(html, "span") as HTMLElement;
        node.style.setProperty(property, option);
        range.surroundContents(node);
        range.selectNodeContents(node);
      }
    } else if (format === "displaymath") {
      const block =
        range.startContainer.parentElement?.closest("p, h1, h2, h3, pre");
      if (
        !block ||
        !input.contains(block) ||
        block.textContent !== range.toString()
      )
        return;
      const math = doc.createElementNS(html, "pre");
      math.className = "math";
      math.textContent = `$$${range.toString()}$$`;
      block.replaceWith(math);
      range.selectNodeContents(math);
    } else if (format === "code" || format === "math" || format === "cloze") {
      if (
        range.startContainer !== range.endContainer ||
        range.startContainer.nodeType !== 3
      )
        return;
      const value = selection.toString();
      const node =
        format === "cloze"
          ? doc.createTextNode(`{{${value}}}`)
          : doc.createElementNS(html, format === "math" ? "span" : "code");
      if (format === "math") (node as Element).className = "math";
      if (format !== "cloze")
        node.textContent = format === "math" ? `$${value}$` : value;
      range.deleteContents();
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      const tag =
        format === "quote"
          ? "blockquote"
          : format === "paragraph"
            ? "p"
            : format === "mono"
              ? "pre"
              : format;
      if (!formatBlocks(input, range, tag))
        doc.execCommand("formatBlock", false, tag);
    }
    selection.collapseToEnd();
    return true;
  }

  hide() {
    this.bar.hidden = true;
    this.input = undefined;
    this.anchor = undefined;
    this.selectionRange = undefined;
    this.extra.hidden = this.palette.hidden = true;
    this.more.setAttribute("aria-expanded", "false");
  }

  destroy() {
    const doc = this.win.document;
    doc.removeEventListener("selectionchange", this.position);
    doc.removeEventListener("select", this.position, true);
    doc.removeEventListener("mouseup", this.position);
    doc.removeEventListener("keyup", this.position);
    doc.removeEventListener("scroll", this.position, true);
    doc.removeEventListener("focusin", this.position);
    doc.removeEventListener("focusout", this.focusOut);
    doc.removeEventListener("keydown", this.keydown, true);
    this.win.removeEventListener("resize", this.position);
    this.bar.remove();
  }
}
