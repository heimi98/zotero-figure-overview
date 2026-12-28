import { getString } from "../utils/locale";
import { setAction } from "./icon-button";
import { countTags, UNTAGGED } from "./overview-filters";

const html = "http://www.w3.org/1999/xhtml";

export class TagFilter {
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly clear: HTMLButtonElement;
  private readonly options: HTMLElement;
  private selected = new Set<string>();
  private counts = new Map<string, number>();

  constructor(
    private readonly doc: Document,
    private readonly onChange: () => void,
  ) {
    this.button = doc.getElementById(
      "overview-tag-filter",
    ) as HTMLButtonElement;
    this.panel = doc.getElementById("overview-tag-panel") as HTMLElement;
    this.search = doc.getElementById("overview-tag-search") as HTMLInputElement;
    this.clear = doc.getElementById("overview-tag-clear") as HTMLButtonElement;
    this.options = doc.getElementById("overview-tag-options") as HTMLElement;
    setAction(this.button, "overview-filter-tags");
    setAction(this.clear, "overview-clear-tags");
    this.search.placeholder = getString("overview-search-tags");
    this.search.setAttribute("aria-label", this.search.placeholder);
    this.search.addEventListener("input", () => this.renderOptions());
    this.button.addEventListener("click", () => {
      if (!this.panel.hidden) {
        this.close();
        return;
      }
      this.panel.hidden = false;
      this.button.setAttribute("aria-expanded", "true");
      this.search.value = "";
      this.renderOptions();
      this.search.focus();
    });
    this.clear.addEventListener("click", () => {
      this.selected.clear();
      this.search.value = "";
      this.onChange();
      this.search.focus();
    });
    doc.addEventListener("pointerdown", (event) => {
      if (!(event.target as Element).closest(".tag-filter")) this.close();
    });
    doc.addEventListener("keydown", (event) => {
      if (this.panel.hidden || (event as KeyboardEvent).key !== "Escape")
        return;
      event.preventDefault();
      this.close();
      this.button.focus();
    });
  }

  close() {
    this.panel.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
  }

  update(groups: string[][], selected: Set<string>) {
    this.selected = selected;
    this.counts = countTags(groups);
    // Keep a selected tag removable when the last matching card disappears.
    for (const tag of selected) {
      if (!this.counts.has(tag)) this.counts.set(tag, 0);
    }
    const count = selected.size;
    this.button.dataset.count = count ? String(count) : "";
    this.button.setAttribute(
      "aria-label",
      count ? `${this.button.title} (${count})` : this.button.title,
    );
    this.clear.disabled = !count;
    if (!this.panel.hidden) this.renderOptions();
  }

  private renderOptions() {
    const query = this.search.value.trim().toLocaleLowerCase();
    const tags = Array.from(this.counts.keys()).sort(
      (a, b) =>
        Number(this.selected.has(b)) - Number(this.selected.has(a)) ||
        a.localeCompare(b),
    );
    const focused = this.doc.activeElement;
    const previousScroll = this.options.scrollTop;
    this.options.replaceChildren();
    for (const tag of tags) {
      const name = tag === UNTAGGED ? getString("overview-untagged") : tag;
      if (!name.toLocaleLowerCase().includes(query)) continue;
      const row = this.doc.createElementNS(html, "label");
      const checkbox = this.doc.createElementNS(
        html,
        "input",
      ) as HTMLInputElement;
      checkbox.type = "checkbox";
      checkbox.dataset.tag = tag;
      checkbox.checked = this.selected.has(tag);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) this.selected.add(tag);
        else this.selected.delete(tag);
        this.onChange();
      });
      const count = this.doc.createElementNS(html, "span");
      count.textContent = String(this.counts.get(tag));
      row.append(checkbox, name, count);
      this.options.append(row);
      if (focused?.getAttribute("data-tag") === tag) checkbox.focus();
    }
    if (!this.options.childElementCount) {
      this.options.textContent = getString("overview-no-tags");
    }
    this.options.scrollTop = previousScroll;
  }
}
