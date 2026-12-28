import { getString } from "../utils/locale";
import { action, setAction } from "./icon-button";
import { EditHistory } from "./edit-history";
import {
  saveAnnotationField,
  saveNote,
  type NoteRecord,
  type TextField,
  type EditableAnnotation,
} from "./overview-data";
import {
  createPreview,
  showAnnotation,
  showNote,
  serializeNote,
} from "./preview";

const SAVE_DELAY = 500;
// Reader can queue an edit for up to ten seconds before notifying Zotero.
const READER_SAVE_WINDOW = 10000;
const namespace = "http://www.w3.org/1999/xhtml";

// Keep dirty fields alive when filtering or switching tabs, including during
// an in-flight save. A single field never has two commits running at once.
export class CardEditor {
  readonly element: HTMLElement;
  readonly controls: HTMLElement;
  private readonly input: HTMLElement;
  private readonly textarea?: HTMLTextAreaElement;
  private readonly preview: HTMLElement;
  private readonly status: HTMLElement;
  private readonly warning: HTMLElement;
  private readonly edit: HTMLButtonElement;
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;
  private history: EditHistory;
  private timer?: number;
  private saving?: Promise<void>;
  private composing = false;
  private blocked = false;
  private original: string;
  private lastCommit = 0;
  private conflictingValue?: string;

  constructor(
    private readonly win: Window,
    private readonly record: EditableAnnotation | NoteRecord,
    private readonly field: TextField | "note",
    private readonly pending: Set<CardEditor>,
    private readonly inReader = false,
  ) {
    this.original =
      "html" in record
        ? record.html
        : field === "annotationText"
          ? record.text
          : record.comment;
    this.element = win.document.createElementNS(
      namespace,
      "section",
    ) as HTMLElement;
    this.element.className =
      field === "note" ? "note-field" : "annotation-field";
    const header = win.document.createElementNS(
      namespace,
      "div",
    ) as HTMLElement;
    this.controls = header;
    header.className = "field-header";
    const title = getString(
      field === "note"
        ? "format-body"
        : field === "annotationText"
          ? "overview-excerpt"
          : "overview-comment",
    );
    const label = win.document.createElementNS(namespace, "span");
    if (field !== "note") label.textContent = title;
    this.status = win.document.createElementNS(
      namespace,
      "span",
    ) as HTMLElement;
    this.status.setAttribute("role", "status");
    this.warning = win.document.createElementNS(
      namespace,
      "div",
    ) as HTMLElement;
    this.warning.className = "save-warning";
    this.edit = action(win, "overview-edit", () =>
      this.setEditing(Boolean(this.input.hidden)),
    );
    this.undo = action(win, "overview-undo", () => this.restore(false));
    this.redo = action(win, "overview-redo", () => this.restore(true));
    this.redo.classList.add("redo");
    this.undo.hidden = this.redo.hidden = true;
    if (field !== "note") header.append(label);
    header.append(this.status, this.undo, this.redo, this.edit);
    if (field === "note") {
      this.edit.title = getString("format-edit-note");
      this.edit.setAttribute("aria-label", this.edit.title);
    }
    this.preview = createPreview(win);
    if (field === "annotationComment" && record.editable) {
      this.preview.dataset.placeholder = getString("overview-add-comment");
      if (inReader) {
        this.preview.addEventListener("click", () => {
          if (!this.preview.hasChildNodes()) this.setEditing(true);
        });
      }
    }
    if (this.inReader) {
      this.element.classList.add("zfo-editor");
      this.preview.classList.add("zfo-preview");
    }
    if ("html" in record) {
      this.input = win.document.createElementNS(
        namespace,
        "div",
      ) as HTMLElement;
      this.input.className = "note-editor overview-preview";
      this.input.setAttribute("role", "textbox");
      this.input.setAttribute("aria-multiline", "true");
      this.input.addEventListener("paste", (event: Event) => {
        event.preventDefault();
        const text = (event as ClipboardEvent).clipboardData?.getData(
          "text/plain",
        );
        if (text) win.document.execCommand("insertText", false, text);
      });
      this.input.addEventListener("drop", (event: Event) =>
        event.preventDefault(),
      );
      this.input.addEventListener("click", (event: Event) => {
        if ((event.target as Element).closest("a")) event.preventDefault();
      });
    } else {
      this.textarea = win.document.createElementNS(
        namespace,
        "textarea",
      ) as HTMLTextAreaElement;
      this.input = this.textarea;
      // Reader's window-level keyboard handler checks .content before it
      // deletes the selected annotation. Its capture listener runs first.
      if (this.inReader) this.input.classList.add("content");
    }
    this.input.hidden = true;
    this.setValue(this.original);
    this.history = new EditHistory(this.getValue());
    this.input.setAttribute("aria-label", title);
    this.input.addEventListener("compositionstart", () => {
      this.composing = true;
      this.win.clearTimeout(this.timer);
    });
    this.input.addEventListener("compositionend", () => {
      this.composing = false;
      this.changed();
    });
    this.input.addEventListener("input", (event: Event) => {
      if (!this.composing) this.changed((event as InputEvent).inputType);
    });
    this.input.addEventListener("keydown", (event: Event) => {
      const key = event as KeyboardEvent;
      if (
        this.composing ||
        key.isComposing ||
        key.altKey ||
        !(key.ctrlKey || key.metaKey)
      )
        return;
      const letter = key.key.toLowerCase();
      if (letter !== "z" && !(letter === "y" && key.ctrlKey)) return;
      key.preventDefault();
      key.stopPropagation();
      this.restore(key.shiftKey || letter === "y");
    });
    this.input.addEventListener("beforeinput", (event: Event) => {
      const type = (event as InputEvent).inputType;
      if (type !== "historyUndo" && type !== "historyRedo") return;
      event.preventDefault();
      this.restore(type === "historyRedo");
    });
    this.input.addEventListener("blur", () => void this.flush());
    if (record.editable) {
      this.preview.addEventListener(
        field === "note" || this.inReader ? "dblclick" : "click",
        (event: Event) => {
          if (
            !(event.target as Element).closest("a,button") &&
            (field === "note" ||
              this.inReader ||
              !win.getSelection()?.toString())
          ) {
            this.setEditing(true);
          }
        },
      );
    } else {
      this.edit.hidden = true;
    }
    if (field !== "note") this.element.append(header);
    this.element.append(this.input, this.preview, this.warning);
  }

  setEditing(editing: boolean) {
    if (!this.record.editable || (!editing && this.input.hidden)) return;
    if (!editing) this.input.blur();
    if (!this.textarea) {
      this.preview.hidden = editing;
      this.input.contentEditable = String(editing);
    }
    this.input.hidden = !editing;
    this.updateHistoryControls();
    if (!editing && !this.blocked) this.status.textContent = "";
    setAction(this.edit, editing ? "overview-done" : "overview-edit");
    if (!editing && !this.textarea) {
      this.edit.title = getString("format-edit-note");
      this.edit.setAttribute("aria-label", this.edit.title);
    }
    if (editing) {
      this.resize();
      this.input.focus();
    } else {
      if (!this.textarea)
        this.renderPreview(
          this.pending.has(this) ? this.getValue() : this.original,
        );
      else if (!this.pending.has(this)) this.setValue(this.original);
      void this.flush();
    }
  }

  private resize() {
    if (!this.textarea) return;
    this.input.style.height = "auto";
    this.input.style.height = `${this.input.scrollHeight + 2}px`;
  }

  private restore(redo: boolean) {
    if (this.composing || this.blocked) return;
    const value = this.history.step(redo);
    if (value === undefined) return;
    this.setValue(value);
    if (!this.input.hidden) {
      this.input.focus();
      if (this.textarea)
        this.textarea.setSelectionRange(value.length, value.length);
      else
        this.win
          .getSelection()
          ?.collapse(this.input, this.input.childNodes.length);
    }
    this.changed();
  }

  private updateHistoryControls() {
    this.undo.hidden = this.input.hidden || !this.history.canUndo;
    this.redo.hidden = this.input.hidden || !this.history.canRedo;
    this.undo.disabled = this.redo.disabled = this.blocked;
  }

  private changed(inputType?: string) {
    this.resize();
    const value = this.getValue();
    this.history.record(value, inputType);
    this.updateHistoryControls();
    if (!this.preview.hidden) this.renderPreview(value);
    this.pending.add(this);
    this.win.clearTimeout(this.timer);
    if (this.composing || this.blocked) return;
    this.status.textContent = getString("overview-saving");
    this.timer = this.win.setTimeout(() => void this.flush(), SAVE_DELAY);
  }

  // Never overwrite a live draft in response to a Reader notification.
  updateField(record: EditableAnnotation | NoteRecord) {
    this.update(
      "html" in record
        ? record.html
        : this.field === "annotationText"
          ? record.text
          : record.comment,
    );
  }

  update(value: string) {
    if (
      this.blocked &&
      this.conflictingValue !== undefined &&
      value !== this.conflictingValue
    ) {
      this.showConflict(value);
      return;
    }
    if (this.pending.has(this) || value === this.original) return;
    if (this.textarea && Date.now() - this.lastCommit < READER_SAVE_WINDOW) {
      this.pending.add(this);
      this.showConflict(value);
      return;
    }
    this.original = value;
    this.status.textContent = "";
    this.setValue(value);
    this.history = new EditHistory(this.getValue());
    this.updateHistoryControls();
  }

  getValue() {
    return this.textarea ? this.textarea.value : serializeNote(this.input);
  }

  private renderPreview(value: string) {
    if ("html" in this.record)
      showNote(this.preview, { ...this.record, html: value });
    else showAnnotation(this.preview, value);
  }

  private setValue(value: string) {
    if (this.textarea) {
      this.textarea.value = value;
      if (!this.input.hidden) this.resize();
    } else if ("html" in this.record) {
      showNote(this.input, { ...this.record, html: value }, true);
    }
    this.renderPreview(value);
  }

  async flush() {
    this.win.clearTimeout(this.timer);
    if (this.composing || this.blocked || !this.pending.has(this)) return;
    if (!this.saving) {
      this.saving = this.commit().finally(() => {
        this.saving = undefined;
      });
    }
    await this.saving;
  }

  private async commit() {
    try {
      while (!this.composing && !this.blocked) {
        const value = this.getValue();
        const result =
          "html" in this.record
            ? await saveNote(this.record, this.original, value)
            : await saveAnnotationField(
                this.record,
                this.field as TextField,
                this.original,
                value,
              );
        if (!result.saved) {
          this.showConflict(result.current);
          return;
        }
        this.original = result.current;
        this.lastCommit = Date.now();
        if ("html" in this.record) this.record.html = result.current;
        else if (this.field === "annotationText")
          this.record.text = result.current;
        else this.record.comment = result.current;
        if (value !== this.getValue()) continue;
        this.pending.delete(this);
        if (this.input.hidden && value !== result.current)
          this.setValue(result.current);
        this.status.textContent = this.input.hidden
          ? ""
          : getString("overview-saved");
        return;
      }
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      this.blocked = true;
      this.updateHistoryControls();
      this.status.textContent = getString("overview-failed");
      this.warning.replaceChildren(
        action(this.win, "overview-retry", () => this.retry()),
      );
    }
  }

  private retry() {
    this.warning.replaceChildren();
    this.conflictingValue = undefined;
    this.blocked = false;
    this.updateHistoryControls();
    this.status.textContent = getString("overview-saving");
    void this.flush();
  }

  private showConflict(current: string) {
    this.blocked = true;
    this.updateHistoryControls();
    this.conflictingValue = current;
    this.status.textContent = getString("overview-failed");
    // Show the draft alongside the conflict without reopening a closed editor
    // or stealing focus from another field.
    if (this.input.hidden) this.renderPreview(this.getValue());
    const latest = this.win.document.createElementNS(namespace, "pre");
    if ("html" in this.record)
      showNote(latest as HTMLElement, { ...this.record, html: current });
    else latest.textContent = current;
    this.warning.replaceChildren(
      getString("overview-conflict"),
      latest,
      action(this.win, "overview-keep", () => {
        this.original = current;
        this.retry();
      }),
      action(this.win, "overview-reload", () => {
        this.blocked = false;
        this.conflictingValue = undefined;
        this.lastCommit = 0;
        this.pending.delete(this);
        this.warning.replaceChildren();
        this.original = current;
        this.setValue(current);
        this.history = new EditHistory(this.getValue());
        this.updateHistoryControls();
        this.status.textContent = "";
      }),
    );
  }
}
