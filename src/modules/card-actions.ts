import { getString } from "../utils/locale";
import { action, setAction } from "./icon-button";
import { TagSuggestions } from "./tag-suggestions";
import {
  canEditCard,
  changeCardItem,
  type CardIdentity,
} from "./overview-data";

const html = "http://www.w3.org/1999/xhtml";

export class CardActions {
  readonly element: HTMLElement;
  private readonly chips: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly suggestions: TagSuggestions;
  private readonly add: HTMLButtonElement;
  private readonly remove: HTMLButtonElement;
  private readonly status: HTMLElement;
  private busy = false;

  constructor(
    private readonly win: Window,
    private readonly record: CardIdentity,
    private readonly prepareDelete: () => Promise<boolean>,
  ) {
    this.element = win.document.createElementNS(html, "footer") as HTMLElement;
    this.element.className = "card-actions";
    this.chips = win.document.createElementNS(html, "div") as HTMLElement;
    this.chips.className = "card-tags";
    this.input = win.document.createElementNS(
      html,
      "input",
    ) as HTMLInputElement;
    this.input.type = "text";
    this.input.placeholder = getString("overview-tag-name");
    this.input.setAttribute("aria-label", this.input.placeholder);
    this.input.hidden = true;
    this.suggestions = new TagSuggestions(
      this.input,
      record.libraryID,
      record.id,
      (tag) => {
        void this.apply({ action: "add", tag });
      },
    );
    this.add = action(win, "overview-add-tag", () => this.addTag());
    this.input.addEventListener("keydown", (event) => {
      const key = event as KeyboardEvent;
      if (key.isComposing || key.keyCode === 229) return;
      if (this.suggestions.handleKey(key)) {
        key.preventDefault();
        return;
      }
      if (key.key === "Enter") {
        key.preventDefault();
        this.addTag();
      } else if (key.key === "Escape") {
        key.preventDefault();
        this.closeTagInput();
        this.add.focus();
      }
    });
    this.remove = action(win, "overview-delete", () => this.deleteItem());
    this.remove.classList.add("delete-item");
    this.status = win.document.createElementNS(html, "div") as HTMLElement;
    this.status.setAttribute("role", "status");
    this.element.append(
      this.chips,
      this.input,
      this.add,
      this.remove,
      this.suggestions.element,
      this.status,
    );
    this.refresh();
  }

  refresh() {
    const item = Zotero.Items.get(this.record.id);
    if (!item || item.deleted) return;
    const editable = canEditCard(item);
    const colors = Zotero.Tags.getColors(item.libraryID);
    this.chips.replaceChildren();
    const tags = item.getTags();
    this.suggestions.updateAssigned(tags.map(({ tag }) => tag));
    for (const { tag } of tags) {
      const chip = this.win.document.createElementNS(
        html,
        "span",
      ) as HTMLElement;
      chip.className = "card-tag";
      const color = colors.get(tag)?.color;
      if (color) chip.style.setProperty("--tag-color", color);
      chip.textContent = tag;
      if (editable) {
        const button = this.win.document.createElementNS(
          html,
          "button",
        ) as HTMLButtonElement;
        button.type = "button";
        button.textContent = "×";
        button.title = getString("overview-remove-tag", { args: { tag } });
        button.setAttribute("aria-label", button.title);
        button.addEventListener(
          "click",
          () => void this.apply({ action: "remove", tag }),
        );
        chip.append(button);
      }
      this.chips.append(chip);
    }
    this.add.hidden = !editable;
    const library = Zotero.Libraries.get(item.libraryID);
    this.remove.hidden = !editable || !library || !library.hasTrash;
    if (!editable) this.closeTagInput();
    this.element.hidden = !editable && !this.chips.childElementCount;
  }

  private addTag() {
    const tag = this.input.value.trim();
    if (this.input.hidden || !tag) {
      this.input.hidden = false;
      setAction(this.add, "overview-save-tag");
      this.input.focus();
      return;
    }
    void this.apply({ action: "add", tag });
  }

  private closeTagInput() {
    this.input.value = "";
    this.input.hidden = true;
    this.suggestions.reset();
    setAction(this.add, "overview-add-tag");
  }

  private deleteItem() {
    const item = Zotero.Items.get(this.record.id);
    if (!item || this.busy) return;
    const message = getString(
      item.isNote() ? "overview-delete-note" : "overview-delete-annotation",
    );
    if (this.win.confirm(message)) void this.apply({ action: "trash" });
  }

  private async apply(change: Parameters<typeof changeCardItem>[1]) {
    if (this.busy) return;
    this.busy = true;
    this.status.textContent = "";
    this.input.disabled = true;
    try {
      if (change.action === "trash" && !(await this.prepareDelete())) {
        this.status.textContent = getString("overview-unsaved");
        return;
      }
      await changeCardItem(this.record, change);
      if (change.action === "add") this.closeTagInput();
      if (change.action !== "trash") this.refresh();
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      this.status.textContent = getString("overview-failed");
    } finally {
      this.busy = false;
      this.input.disabled = false;
    }
  }
}
