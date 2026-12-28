import { isWebLink, renderAnnotation, renderMath } from "./markdown";
import type { NoteRecord } from "./overview-data";

const htmlNamespace = "http://www.w3.org/1999/xhtml";
const noteTags = new Set([
  "div",
  "p",
  "span",
  "br",
  "hr",
  "b",
  "i",
  "u",
  "s",
  "strike",
  "em",
  "strong",
  "del",
  "sub",
  "sup",
  "mark",
  "blockquote",
  "ol",
  "ul",
  "li",
  "pre",
  "code",
  "a",
  "table",
  "thead",
  "tbody",
  "tr",
  "td",
  "th",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

export function createPreview(win: Window) {
  const preview = win.document.createElementNS(
    htmlNamespace,
    "div",
  ) as HTMLDivElement;
  preview.className = "overview-preview";
  preview.addEventListener("click", (event) => {
    const target = event.target as Element;
    const button = target.closest("button.cloze");
    if (button) {
      event.stopPropagation();
      const expanded = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(expanded));
      button
        .querySelector(".cloze-answer")
        ?.toggleAttribute("hidden", !expanded);
      button.querySelector(".cloze-blank")?.toggleAttribute("hidden", expanded);
      return;
    }
    const link = target.closest("a");
    if (link) {
      event.preventDefault();
      event.stopPropagation();
      const url = link.getAttribute("href");
      if (url && isWebLink(url)) Zotero.launchURL(url);
    }
  });
  return preview;
}

// The overview is a XUL document. Parse generated HTML in an inert HTML template
// so KaTeX's MathML, SVG and HTML entities retain their proper namespaces.
export function parseHTML(doc: Document, html: string) {
  const template = doc.implementation
    .createHTMLDocument("")
    .createElement("template");
  template.innerHTML = html;
  return template.content;
}

export function showAnnotation(preview: HTMLElement, source: string) {
  const doc = preview.ownerDocument!;
  const content = parseHTML(doc, renderAnnotation(source));
  installBlanks(doc, content);
  preview.replaceChildren(content);
}

function installBlanks(doc: Document, content: ParentNode) {
  // Gecko's privileged HTML parser removes form controls. Create each button
  // in the overview document after parsing the escaped answer as text.
  const markers = Array.from(
    content.querySelectorAll("span.cloze"),
  ) as Element[];
  for (const marker of markers) {
    if (!marker) continue;
    const button = doc.createElementNS(htmlNamespace, "button");
    button.setAttribute("type", "button");
    button.setAttribute("class", "cloze");
    button.setAttribute("aria-expanded", "false");
    const blank = doc.createElementNS(htmlNamespace, "span");
    blank.className = "cloze-blank";
    blank.textContent = "＿＿";
    marker.className = "cloze-answer";
    marker.setAttribute("hidden", "");
    marker.replaceWith(button);
    button.append(blank, marker);
  }
}

export function showNote(
  preview: HTMLElement,
  note: NoteRecord,
  editing = false,
) {
  const doc = preview.ownerDocument!;
  const source = parseHTML(doc, note.html);
  // Only copy known formatting elements. Never adopt arbitrary note HTML into
  // a privileged window or let a note load external image URLs.
  function copyChildren(from: Node, to: Node) {
    for (const child of Array.from(from.childNodes)) {
      if (!child) continue;
      if (child.nodeType === 3) {
        const text = child.textContent || "";
        if (
          !editing &&
          !from.parentElement?.closest("code, pre, .math") &&
          text.includes("{{")
        ) {
          let start = 0;
          for (const match of text.matchAll(/\{\{([^{}\n]+)\}\}/g)) {
            to.appendChild(doc.createTextNode(text.slice(start, match.index)));
            const marker = doc.createElementNS(htmlNamespace, "span");
            marker.className = "cloze";
            marker.textContent = match[1];
            to.appendChild(marker);
            start = match.index! + match[0].length;
          }
          to.appendChild(doc.createTextNode(text.slice(start)));
        } else {
          to.appendChild(doc.createTextNode(text));
        }
        continue;
      }
      if (child.nodeType !== 1) continue;
      const element = child as Element;
      const tag = element.localName;
      if (element.namespaceURI !== htmlNamespace) continue;
      if (tag === "img") {
        const key = element.getAttribute("data-attachment-key");
        const image = doc.createElementNS(
          htmlNamespace,
          "img",
        ) as HTMLImageElement;
        image.alt = element.getAttribute("alt") || "";
        if (key) {
          image.setAttribute("data-attachment-key", key);
          for (const name of ["width", "height", "data-annotation"]) {
            const value = element.getAttribute(name);
            if (value) image.setAttribute(name, value);
          }
          to.appendChild(image);
          void loadNoteImage(image, note, key);
        }
        continue;
      }
      if (!noteTags.has(tag)) continue;
      const output = doc.createElementNS(htmlNamespace, tag);
      if (editing) {
        // Keep the note schema and citation/annotation metadata in the editable DOM.
        for (const attr of Array.from(element.attributes)) {
          if (!attr) continue;
          if (
            attr.name.startsWith("data-") ||
            ["class", "dir", "colspan", "rowspan", "start"].includes(attr.name)
          ) {
            output.setAttribute(attr.name, attr.value);
          }
        }
        if (
          element.classList.contains("citation") ||
          element.hasAttribute("data-annotation")
        ) {
          output.setAttribute("contenteditable", "false");
        }
      }
      const style = (element as HTMLElement).style;
      const target = (output as HTMLElement).style;
      for (const name of [
        "color",
        "background-color",
        "text-align",
        "font-weight",
        "font-style",
        "text-decoration",
      ]) {
        const value = style.getPropertyValue(name);
        if (value) target.setProperty(name, value);
      }
      const indent = Number(element.getAttribute("data-indent"));
      if (Number.isInteger(indent) && indent > 0) {
        target.paddingInlineStart = `${Math.min(indent, 10) * 40}px`;
      }
      if (
        !editing &&
        element.classList.contains("math") &&
        (tag === "span" || tag === "pre")
      ) {
        const math = (element.textContent || "")
          .trim()
          .replace(/^\$\$?|\$\$?$/g, "");
        output.appendChild(parseHTML(doc, renderMath(math, tag === "pre")));
      } else {
        const href = element.getAttribute("href");
        if (tag === "a" && href && isWebLink(href))
          output.setAttribute("href", href);
        if (element.classList.contains("citation"))
          output.classList.add("citation");
        copyChildren(element, output);
      }
      to.appendChild(output);
    }
  }
  preview.replaceChildren();
  copyChildren(source, preview);
  if (!editing) installBlanks(doc, preview);
}

export function serializeNote(editor: HTMLElement) {
  const doc = editor.ownerDocument!.implementation.createHTMLDocument("");
  const template = doc.createElement("template");
  for (const child of Array.from(editor.childNodes)) {
    if (child) template.content.appendChild(doc.importNode(child, true));
  }
  for (const element of Array.from(
    template.content.querySelectorAll("[contenteditable], img"),
  ) as Element[]) {
    element.removeAttribute("contenteditable");
    // The image's local path belongs only to the preview. Zotero persists the key.
    if (element.localName === "img") element.removeAttribute("src");
  }
  return String(template.innerHTML);
}

export async function getNoteImagePath(note: NoteRecord, key: string) {
  try {
    const item = await Zotero.Items.getByLibraryAndKeyAsync(
      note.libraryID,
      key,
    );
    if (
      !item ||
      item.deleted ||
      item.parentItemID !== note.id ||
      !item.isEmbeddedImageAttachment()
    )
      return;
    return await item.getFilePathAsync();
  } catch (error) {
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
  }
}

async function loadNoteImage(
  image: HTMLImageElement,
  note: NoteRecord,
  key: string,
) {
  const path = await getNoteImagePath(note, key);
  if (path) image.src = Zotero.File.pathToFileURI(path);
}
