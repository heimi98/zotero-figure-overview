import type { AnnotationRecord } from "./figure-annotations";
import type { NoteRecord } from "./overview-data";
import { getNoteImagePath, parseHTML } from "./preview";
import { isWebLink } from "./markdown";

function imageMarkdown(alt: string, url: string) {
  return `![${alt.replace(/[[\]\n]/g, " ")}](${url})`;
}

function markdown(node: Node, images: Map<string, string>): string {
  if (node.nodeType === 3) return node.textContent || "";
  const element = node as Element;
  const tag = element.localName;
  const children = Array.from(node.childNodes) as Node[];
  const content = children.map((child) => markdown(child, images)).join("");
  if (element.classList?.contains("math")) {
    const delimiter = tag === "pre" ? "$$" : "$";
    const formula = content.trim().replace(/^\$\$?|\$\$?$/g, "");
    return tag === "pre"
      ? `$$\n${formula}\n$$\n\n`
      : delimiter + formula + delimiter;
  }
  if (/^h[1-6]$/.test(tag))
    return "#".repeat(Number(tag[1])) + " " + content.trim() + "\n\n";
  switch (tag) {
    case "p":
    case "div":
      return content.trim() + "\n\n";
    case "br":
      return "  \n";
    case "hr":
      return "\n---\n\n";
    case "b":
    case "strong":
      return `**${content}**`;
    case "i":
    case "em":
      return `*${content}*`;
    case "u":
    case "sub":
    case "sup":
      return `<${tag}>${content}</${tag}>`;
    case "s":
    case "del":
    case "strike":
      return `~~${content}~~`;
    case "code":
      return "`" + content + "`";
    case "pre":
      return "```\n" + node.textContent + "\n```\n\n";
    case "blockquote":
      return (
        content
          .trim()
          .split("\n")
          .map((line) => "> " + line)
          .join("\n") + "\n\n"
      );
    case "ul":
    case "ol":
      return (
        (Array.from(element.children) as Element[])
          .map((child, index) => {
            const prefix = tag === "ul" ? "- " : `${index + 1}. `;
            return (
              prefix + markdown(child, images).trim().replace(/\n/g, "\n    ")
            );
          })
          .join("\n") + "\n\n"
      );
    case "a": {
      const href = element.getAttribute("href") || "";
      return isWebLink(href) ? `[${content}](<${href}>)` : content;
    }
    case "img": {
      const alt = element.getAttribute("alt") || "";
      const url = images.get(element.getAttribute("data-attachment-key") || "");
      return url ? imageMarkdown(alt, url) : alt;
    }
    case "table": {
      const rows = (
        Array.from(element.querySelectorAll("tr")) as Element[]
      ).map((row) =>
        (Array.from(row.children) as Element[]).map((cell) =>
          markdown(cell, images)
            .trim()
            .replace(/\|/g, "\\|")
            .replace(/\n+/g, "<br>"),
        ),
      );
      if (!rows.length) return "";
      rows.splice(
        1,
        0,
        rows[0].map(() => "---"),
      );
      return (
        rows.map((cells) => "| " + cells.join(" | ") + " |").join("\n") + "\n\n"
      );
    }
    default:
      return content;
  }
}

async function noteMarkdown(doc: Document, note: NoteRecord, html: string) {
  const source = parseHTML(doc, html);
  const images = new Map<string, string>();
  for (const img of Array.from(
    source.querySelectorAll("img[data-attachment-key]"),
  ) as Element[]) {
    const key = img.getAttribute("data-attachment-key")!;
    const path = await getNoteImagePath(note, key);
    if (path)
      images.set(key, await Zotero.File.generateDataURI(path, "image/png"));
  }
  return markdown(source, images).trim();
}

function copyImage(win: Window, uri: string, text: string) {
  const { interfaces } = Components;
  const classes = Components.classes as unknown as Record<
    string,
    nsIFactory & {
      getService<T extends nsIID>(iid: T): nsQIResult<T>;
    }
  >;
  const transfer = classes["@mozilla.org/widget/transferable;1"].createInstance(
    interfaces.nsITransferable,
  );
  transfer.init(null!);
  const value = classes["@mozilla.org/supports-string;1"].createInstance(
    interfaces.nsISupportsString,
  );
  value.data = text;
  transfer.addDataFlavor("text/plain");
  transfer.setTransferData("text/plain", value);
  const png = win.atob(uri.slice(uri.indexOf(",") + 1));
  const tools = classes["@mozilla.org/image/tools;1"].getService(
    interfaces.imgITools,
  );
  const image = tools.decodeImageFromBuffer(png, png.length, "image/png");
  transfer.addDataFlavor("image/png");
  transfer.setTransferData("image/png", image);
  const clipboard = classes["@mozilla.org/widget/clipboard;1"].getService(
    interfaces.nsIClipboard,
  );
  clipboard.setData(transfer, null!, clipboard.kGlobalClipboard!);
}

export async function copyCard(
  win: Window,
  record: AnnotationRecord | NoteRecord,
  fields?: string[],
) {
  if ("html" in record) {
    Zotero.Utilities.Internal.copyTextToClipboard(
      await noteMarkdown(win.document, record, fields?.[0] ?? record.html),
    );
    return;
  }
  if (fields && !("imageURI" in record)) {
    Zotero.Utilities.Internal.copyTextToClipboard(
      fields.filter(Boolean).join("\n\n"),
    );
    return;
  }
  const item = Zotero.Items.get(record.id);
  const image = item && (await Zotero.Annotations.toJSON(item)).image;
  const title =
    record.topLevelTitle + (record.pageLabel ? ` p. ${record.pageLabel}` : "");
  const link = `zotero://open-pdf/${record.libraryID === Zotero.Libraries.userLibraryID ? "library" : "groups/" + Zotero.Groups.getByLibraryID(record.libraryID).id}/items/${record.attachmentKey}?annotation=${record.key}`;
  const content = image ? imageMarkdown(title, image) : `[${title}](${link})`;
  const text = [content, fields?.[0] ?? record.comment]
    .filter(Boolean)
    .join("\n\n");
  if (image) {
    try {
      copyImage(win, image, text);
      return;
    } catch (e) {
      Zotero.logError(e instanceof Error ? e : new Error(String(e)));
    }
  }
  Zotero.Utilities.Internal.copyTextToClipboard(text);
}
