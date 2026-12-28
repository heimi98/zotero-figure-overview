import { config } from "../../package.json";
import { getString } from "../utils/locale";
import { CardEditor } from "./annotation-editor";
import { FormatToolbar } from "./format-toolbar";
import {
  createAnnotationRecord,
  type RuntimeAnnotationItem,
} from "./figure-annotations";
import { canEditAnnotation, type EditableAnnotation } from "./overview-data";

type Reader = _ZoteroTypes.ReaderInstance;
type Annotation = _ZoteroTypes.Annotations.AnnotationJson;
const sidebars = new Map<Document, ReaderSidebar>();
const cardSelector = "[data-sidebar-annotation-id]";
let stylesheet: Promise<string> | undefined;

// The reader owns the list, selection, filters and navigation. The plugin
// mounts the same Markdown fields used in the overview inside those cards.
class ReaderSidebar {
  private readonly observer: MutationObserver;
  private readonly style: HTMLStyleElement;
  private readonly button: HTMLButtonElement;
  private readonly sources = new Map<
    string,
    {
      text: string;
      comment: string;
      color: string;
      external: boolean;
      readOnly: boolean;
    }
  >();
  private readonly toolbar: FormatToolbar;
  private readonly pending = new Set<CardEditor>();
  private readonly editors = new Map<string, CardEditor>();
  private active = false;
  private editing?: CardEditor;
  private dragSection?: Element;
  private filtersDirty = false;

  constructor(
    private readonly reader: Reader,
    private readonly doc: Document,
  ) {
    this.toolbar = new FormatToolbar(doc.defaultView!);
    this.style = doc.createElement("style");
    this.button = doc.createElement("button");
    this.button.id = "zfo-reader-toggle";
    this.button.type = "button";
    this.button.className = "toolbar-button";
    this.button.setAttribute("role", "tab");
    this.button.setAttribute("aria-controls", "annotationsView");
    this.button.tabIndex = -1;
    this.button.addEventListener("click", () => {
      const enabled = !this.active;
      const native = this.doc.getElementById(
        "viewAnnotations",
      ) as HTMLButtonElement | null;
      if (enabled && !native?.classList.contains("active")) native?.click();
      this.setActive(enabled);
    });
    doc.addEventListener("click", this.onNativeTab, true);
    doc.addEventListener("mousedown", this.startSelection, true);
    doc.addEventListener("mouseup", this.endSelection, true);
    doc.defaultView!.addEventListener("blur", this.endSelection);
    doc.defaultView!.addEventListener("unload", this.destroy, { once: true });
    this.observer = new doc.defaultView!.MutationObserver(
      (mutations: MutationRecord[]) => {
        for (const mutation of mutations) {
          const target = mutation.target as Element;
          if (target.closest(".zfo-editor")) continue;
          if (!this.button.isConnected) this.mount();
          if (!this.active) continue;
          if (target.closest("#selector") || target.id === "annotationsView") {
            this.refreshFilters();
          }
          const card = target.closest(cardSelector);
          if (card) this.renderCard(card);
          else if (target.id === "annotations") {
            for (const node of Array.from(mutation.addedNodes)) {
              if (node?.nodeType === 1) this.renderCard(node as Element);
            }
          }
        }
      },
    );
    this.observer.observe(
      doc.getElementById("reader-ui") ?? doc.body!,
      Components.utils.cloneInto(
        { childList: true, subtree: true },
        doc.defaultView,
      ),
    );
    stylesheet ??= Zotero.File.getContentsFromURLAsync(
      `chrome://${config.addonRef}/content/reader-sidebar.css`,
    );
    void stylesheet
      .then((css) => {
        if (!sidebars.has(doc)) return;
        this.style.textContent = css;
        doc.head!.append(this.style);
        this.mount();
      })
      .catch((error) => Zotero.logError(error));
  }

  private mount() {
    if (!this.style.isConnected) return;
    const native = this.doc.getElementById("viewAnnotations");
    if (!native) return;
    native.after(this.button);
    this.setActive(
      this.active && native.getAttribute("aria-selected") === "true",
    );
  }

  // Zotero makes the entire excerpt draggable, including the plugin textarea.
  // Release the native drag handle only for a gesture that starts on our text.
  private startSelection = (event: MouseEvent) => {
    this.endSelection();
    if (!this.active || event.button !== 0) return;
    const editor = (event.target as Element).closest(".zfo-editor");
    const section = editor?.closest('[draggable="true"]');
    if (!section) return;
    this.dragSection = section;
    section.setAttribute("draggable", "false");
  };

  private endSelection = () => {
    this.dragSection?.setAttribute("draggable", "true");
    this.dragSection = undefined;
  };

  private onNativeTab = (event: Event) => {
    if (
      this.editing &&
      !this.editing.element.contains(event.target as Node) &&
      !(event.target as Element).closest(".format-toolbar")
    ) {
      this.finishEdit();
    }
    if (
      this.active &&
      (event.target as Element).closest(
        ".sidebar-toolbar [role=tab]:not(#zfo-reader-toggle)",
      )
    ) {
      this.setActive(false);
    }
  };

  private setActive(enabled: boolean) {
    if (!enabled) {
      this.endSelection();
      this.finishEdit();
    }
    this.active = enabled;
    this.button.classList.toggle("active", enabled);
    this.button.setAttribute("aria-selected", String(enabled));
    this.button.title = getString(
      enabled ? "reader-native-annotations" : "reader-rich-annotations",
    );
    this.button.setAttribute("aria-label", this.button.title);
    this.doc
      .getElementById("sidebarContainer")
      ?.classList.toggle("zfo-rich", enabled);
    const native = this.doc.getElementById("viewAnnotations");
    if (native?.classList.contains("active"))
      native.setAttribute("aria-selected", String(!enabled));
    if (enabled) {
      this.refreshFilters();
      for (const card of Array.from(
        this.doc.querySelectorAll(cardSelector),
      ) as Element[]) {
        this.renderCard(card);
      }
    }
  }

  private finishEdit = () => {
    this.editing?.setEditing(false);
    this.toolbar.hide();
    this.editing = undefined;
  };

  update(annotation: Annotation) {
    this.sources.set(annotation.id, {
      text: annotation.text || "",
      comment: annotation.comment || "",
      color: annotation.color || "",
      external: Boolean(annotation.isExternal),
      readOnly: Boolean(annotation.readOnly),
    });
    if (!this.active) return;
    this.refreshFilters();
    const card = this.doc.querySelector(
      `[data-sidebar-annotation-id="${annotation.id}"]`,
    );
    if (card) this.renderCard(card);
  }

  private refreshFilters() {
    if (this.filtersDirty) return;
    this.filtersDirty = true;
    // A reader update can dispatch one header event per card. Rebuild the
    // filter options once after the native list has finished updating.
    Promise.resolve().then(() => {
      this.filtersDirty = false;
      if (!this.active) return;
      const selector = this.doc.getElementById("selector");
      if (!selector) return;
      const colors = new Set<string>();
      const tags = new Set<string>();
      for (const item of this.reader._item.getAnnotations()) {
        if (item.annotationIsExternal) continue;
        colors.add(item.annotationColor.toLowerCase());
        for (const { tag } of item.getTags()) tags.add(tag);
      }
      for (const button of Array.from(
        selector.querySelectorAll("button.color, button.tag"),
      ) as Element[]) {
        const color = button.querySelector("svg [fill]")?.getAttribute("fill");
        const visible = button.classList.contains("color")
          ? !color || colors.has(color.toLowerCase())
          : tags.has(button.textContent || "");
        // Keep an active filter available so it can be cleared.
        button.classList.toggle(
          "zfo-external",
          !visible && !button.classList.contains("selected"),
        );
      }
    });
  }

  private renderCard(card: Element) {
    const key = card.getAttribute("data-sidebar-annotation-id");
    if (!key) return;
    const item = Zotero.Items.getByLibraryAndKey(
      this.reader._item.libraryID,
      key,
    );
    if (
      !item ||
      !item.isAnnotation() ||
      item.parentItemID !== this.reader.itemID
    )
      return;
    const source = this.sources.get(key);
    const external = item.annotationIsExternal || source?.external;
    card.classList.toggle("zfo-external", Boolean(external));
    if (external || item.annotationType === "ink") return;
    const record: EditableAnnotation = {
      ...createAnnotationRecord(item as unknown as RuntimeAnnotationItem),
      type: item.annotationType,
      text: source?.text ?? item.annotationText ?? "",
      comment: source?.comment ?? item.annotationComment ?? "",
      editable: !source?.readOnly && canEditAnnotation(item),
    };
    (card as HTMLElement).style.setProperty(
      "--zfo-color",
      source?.color || record.color,
    );
    for (const field of ["text", "comment"] as const) {
      const section = card.querySelector(`.preview > .${field}`);
      if (!section) continue;
      const id = `${key}:${field}`;
      let editor = this.editors.get(id);
      if (!editor) {
        editor = new CardEditor(
          this.doc.defaultView!,
          record,
          field === "text" ? "annotationText" : "annotationComment",
          this.pending,
          true,
        );
        this.editors.set(id, editor);
        const current = editor;
        const element = editor.element;
        // A background reader can open its editor without emitting focusin.
        const activate = () => {
          if (this.editing === current) return;
          this.finishEdit();
          this.editing = current;
          // A new annotation can otherwise be deleted from its empty comment.
          this.reader._internalReader._enableAnnotationDeletionFromComment = false;
        };
        element.addEventListener("dblclick", (event) => {
          event.stopPropagation();
          if (element.querySelector("textarea:not([hidden])")) activate();
        });
        element.addEventListener("click", (event) => {
          if ((event.target as Element).closest("button, textarea"))
            event.stopPropagation();
        });
        element.addEventListener("focusin", (event: Event) => {
          event.stopPropagation();
          activate();
        });
        element.addEventListener("keydown", (event: Event) => {
          event.stopPropagation();
          if ((event as KeyboardEvent).key === "Escape") this.finishEdit();
        });
      } else {
        editor.updateField(record);
      }
      if (!section.contains(editor.element)) {
        // Reuse the localized prompt for this field, including empty excerpts.
        const placeholder = section
          .querySelector(".expandable-editor .content")
          ?.getAttribute("placeholder");
        editor.element
          .querySelector(".zfo-preview")
          ?.setAttribute(
            "data-placeholder",
            record.editable ? placeholder || "" : "",
          );
        section.append(editor.element);
      }
    }
  }

  destroy = () => {
    this.observer.disconnect();
    this.doc.removeEventListener("click", this.onNativeTab, true);
    this.doc.removeEventListener("mousedown", this.startSelection, true);
    this.doc.removeEventListener("mouseup", this.endSelection, true);
    this.doc.defaultView?.removeEventListener("blur", this.endSelection);
    this.doc.defaultView?.removeEventListener("unload", this.destroy);
    this.setActive(false);
    this.toolbar.destroy();
    for (const editor of this.pending) void editor.flush();
    for (const node of Array.from(
      this.doc.querySelectorAll(".zfo-external"),
    ) as Element[]) {
      node.classList.remove("zfo-external");
    }
    for (const preview of Array.from(
      this.doc.querySelectorAll(".zfo-editor"),
    ) as Element[]) {
      preview.remove();
    }
    this.button.remove();
    this.editors.clear();
    this.style.remove();
    sidebars.delete(this.doc);
  };
}

function getSidebar(reader: Reader, doc: Document) {
  if (reader.type !== "pdf") return;
  let sidebar = sidebars.get(doc);
  if (!sidebar) {
    sidebar = new ReaderSidebar(reader, doc);
    sidebars.set(doc, sidebar);
  }
  return sidebar;
}

const onToolbar: _ZoteroTypes.Reader.EventHandler<"renderToolbar"> = ({
  reader,
  doc,
}) => {
  getSidebar(reader, doc);
};
const onHeader: _ZoteroTypes.Reader.EventHandler<
  "renderSidebarAnnotationHeader"
> = ({ reader, doc, params }) => {
  getSidebar(reader, doc)?.update(params.annotation);
};

export function installReaderSidebar() {
  Zotero.Reader.registerEventListener(
    "renderToolbar",
    onToolbar,
    config.addonID,
  );
  Zotero.Reader.registerEventListener(
    "renderSidebarAnnotationHeader",
    onHeader,
    config.addonID,
  );
  for (const reader of Zotero.Reader._readers) {
    if (reader._iframeWindow) getSidebar(reader, reader._iframeWindow.document);
  }
}

export function uninstallReaderSidebar() {
  Zotero.Reader.unregisterEventListener("renderToolbar", onToolbar);
  Zotero.Reader.unregisterEventListener(
    "renderSidebarAnnotationHeader",
    onHeader,
  );
  for (const sidebar of sidebars.values()) sidebar.destroy();
}
