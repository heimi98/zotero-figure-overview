import { getString } from "../utils/locale";
import { TagSearch } from "./tag-search";

const html = "http://www.w3.org/1999/xhtml";

export class TagSuggestions {
  readonly element: HTMLElement;
  private search?: Promise<TagSearch>;
  private selected = -1;
  private assigned = new Set<string>();

  constructor(
    private readonly input: HTMLInputElement,
    private readonly libraryID: number,
    itemID: number,
    private readonly add: (name: string) => void,
  ) {
    const doc = input.ownerDocument!;
    this.element = doc.createElementNS(html, "div") as HTMLElement;
    this.element.className = "tag-suggestions";
    this.element.id = `tag-suggestions-${itemID}`;
    this.element.setAttribute("role", "listbox");
    this.element.setAttribute(
      "aria-label",
      getString("overview-tag-suggestions"),
    );
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", this.element.id);
    input.addEventListener("input", () => void this.render());
    input.addEventListener("focus", () => void this.render());
    input.addEventListener("blur", () => this.hide());
    this.hide();
  }

  updateAssigned(names: string[]) {
    this.assigned = new Set(names);
    if (!this.element.hidden) void this.render();
  }

  reset() {
    this.search = undefined;
    this.hide();
  }

  private hide() {
    this.selected = -1;
    this.input.removeAttribute("aria-activedescendant");
    this.input.setAttribute("aria-expanded", "false");
    this.element.hidden = true;
    this.element.replaceChildren();
  }

  private async render() {
    this.hide();
    if (!this.input.value.trim()) return;
    const search = (this.search ??= Zotero.Tags.getAll(this.libraryID).then(
      (tags) => new TagSearch(tags.map(({ tag }) => tag)),
    ));
    try {
      const index = await search;
      if (
        this.search !== search ||
        !this.input.isConnected ||
        this.input.hidden ||
        this.input.ownerDocument?.activeElement !== this.input
      )
        return;
      const matches = index.match(this.input.value, this.assigned);
      if (!matches.length) return;
      const doc = this.input.ownerDocument!;
      const options = matches.map(({ name, hint }, i) => {
        const button = doc.createElementNS(html, "button") as HTMLButtonElement;
        button.type = "button";
        button.id = `${this.element.id}-${i}`;
        button.setAttribute("role", "option");
        button.setAttribute("aria-selected", "false");
        button.tabIndex = -1;
        button.textContent = name;
        if (hint) {
          const reading = doc.createElementNS(html, "span");
          reading.textContent = hint;
          button.append(reading);
        }
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => this.add(name));
        button.dataset.tag = name;
        return button;
      });
      this.element.replaceChildren(...options);
      this.element.hidden = false;
      this.input.setAttribute("aria-expanded", "true");
    } catch (error) {
      if (search === this.search) this.search = undefined;
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  handleKey(event: KeyboardEvent) {
    if (this.element.hidden) return false;
    const options = Array.from(this.element.children) as HTMLButtonElement[];
    if (event.key === "Enter" && this.selected >= 0) {
      this.add(options[this.selected].dataset.tag!);
      return true;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
    const direction = event.key === "ArrowDown" ? 1 : -1;
    if (this.selected === -1 && direction < 0) this.selected = options.length;
    this.selected =
      (this.selected + direction + options.length) % options.length;
    options.forEach((item, i) =>
      item.setAttribute("aria-selected", String(i === this.selected)),
    );
    const current = options[this.selected];
    this.input.setAttribute("aria-activedescendant", current.id);
    current.scrollIntoView({ block: "nearest" });
    return true;
  }
}
