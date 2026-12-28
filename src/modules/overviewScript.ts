import { getString } from "../utils/locale";
import { getPref, setPref } from "../utils/prefs";
import {
  createCollapsedCollectionTreeState,
  expandAllCollectionNodes,
  getDescendantKeys,
  readCollectionState,
  sortCollectionTreeNodes,
  type CollectionTreeNode,
  type CollectionTreeSection,
  type CollectionTreeState,
} from "./collection-tree";
import {
  clearFigureAnnotationCache,
  collectFigureAnnotations,
  type FigureAnnotationRecord,
} from "./figure-annotations";
import {
  COLLECTION_KEY_PREFIX,
  UNCATEGORIZED_COLLECTION_KEY,
  clampThumbnailSize,
  clampCardWidth,
  MIN_CARD_WIDTH,
  MAX_CARD_WIDTH,
  createDefaultOverviewFilters,
  getAvailableColors,
  matchesTags,
  recordMatchesOverviewFilters,
  SORT_ORDERS,
  sortOverviewRecords,
  type SortOrder,
  type OverviewFilters,
} from "./overview-filters";
import { openFigureInReader } from "./reader-navigation";
import { CardEditor } from "./annotation-editor";
import { FormatToolbar } from "./format-toolbar";
import { action, setAction } from "./icon-button";
import { CardActions } from "./card-actions";
import { TagFilter } from "./tag-filter";
import { installTooltips } from "./tooltips";
import { copyCard } from "./copy-card";
import {
  collectNotes,
  collectTextAnnotations,
  canEditAnnotation,
  hasExcerpt,
  readNoteRecord,
  readTextRecord,
  type NoteRecord,
  type EditableAnnotation,
  type TextRecord,
} from "./overview-data";
import type { AnnotationRecord } from "./figure-annotations";

type Tab = "image" | "text" | "notes";
type AreaRecord = FigureAnnotationRecord & EditableAnnotation;
const typeLabels = {
  highlight: "overview-highlight",
  underline: "overview-underline",
  note: "overview-note",
  text: "overview-textbox",
} as const;

const XHTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
const HOVER_PREVIEW_DELAY_MS = 1000;
const HOVER_PREVIEW_VIEWPORT_RATIO = 0.72;
const HOVER_PREVIEW_MARGIN = 12;
const INITIAL_EAGER_IMAGE_COUNT = 24;
const INITIAL_EAGER_CARD_COUNT = 12;
const FINAL_EAGER_CARD_COUNT = 4;
const LAZY_IMAGE_ROOT_MARGIN = "640px 0px";
const LAZY_IMAGE_FALLBACK_BATCH_SIZE = 6;
const LAZY_IMAGE_FALLBACK_DELAY_MS = 48;

class OverviewController {
  private records: AreaRecord[] = [];
  private textRecords: TextRecord[] = [];
  private notes: NoteRecord[] = [];
  private tab: Tab = "image";
  private sortOrder: SortOrder = SORT_ORDERS[0];
  private colors = {
    image: new Set<string>(),
    text: new Set<string>(),
    notes: new Set<string>(),
  };
  private libraries = new Set<string>();
  private tagFilter: TagFilter;
  private tags = new Map<number, string[]>();
  private selectedTags = {
    image: new Set<string>(),
    text: new Set<string>(),
    notes: new Set<string>(),
  };
  private pending = new Set<CardEditor>();
  private editors = new Map<number, CardEditor[]>();
  private activeCard?: CardEditor[];
  private formatToolbar: FormatToolbar;
  private actions = new Map<number, CardActions>();
  private observerID?: string;
  private loadVersion = 0;
  private closing = false;
  private filters: OverviewFilters = createDefaultOverviewFilters([]);
  private cardWidths = {
    text: clampCardWidth(getPref("textCardWidth"), 360),
    notes: clampCardWidth(getPref("noteCardWidth"), 320),
  };
  private sections: CollectionTreeSection[] = [];
  private collectionTreeState: CollectionTreeState =
    createCollapsedCollectionTreeState();
  private hoverPreviewTimer: number | null = null;
  private hoverPreviewElement: HTMLElement | null = null;
  private hoverPreviewImage: HTMLImageElement | null = null;
  private imageObserver: IntersectionObserver | null = null;
  private pendingCards = new Map<HTMLElement, TextRecord | NoteRecord>();
  private lazyImageQueue: HTMLImageElement[] = [];
  private lazyImageQueueTimer: number | null = null;

  constructor(
    private readonly win: Window,
    private readonly getOwnerWindow: () => Window | undefined,
  ) {
    this.tagFilter = new TagFilter(win.document, () => this.render());
    this.formatToolbar = new FormatToolbar(win);
  }

  async init() {
    this.win.document.title = getString("overview-title");
    installTooltips(this.win);
    this.initSortMenu();
    const sidebar = this.getElement<HTMLElement>("overview-sidebar");
    const toggle = this.getElement<HTMLButtonElement>(
      "overview-sidebar-toggle",
    );
    const showSidebar = (visible: boolean) => {
      sidebar.hidden = !visible;
      toggle.setAttribute("aria-expanded", String(visible));
      setAction(
        toggle,
        visible ? "overview-hide-sidebar" : "overview-show-sidebar",
      );
      this.fillVisibleCards();
    };
    showSidebar(!getPref("sidebarCollapsed"));
    toggle.addEventListener("click", () => {
      const collapsed = !sidebar.hidden;
      showSidebar(!collapsed);
      setPref("sidebarCollapsed", collapsed);
    });
    this.getGridScrollFrame()!.addEventListener("scroll", () =>
      this.fillVisibleCards(),
    );
    this.win.addEventListener("resize", () => this.fillVisibleCards());
    const tabs = Array.from(
      this.win.document.querySelectorAll("[role=tab]"),
    ) as HTMLButtonElement[];
    for (const [index, button] of tabs.entries()) {
      button.setAttribute("aria-controls", this.getGrid().id);
      button.title = getString(
        button.dataset.tab === "image"
          ? "overview-image"
          : button.dataset.tab === "text"
            ? "overview-text"
            : "overview-notes",
      );
      button.tabIndex = index ? -1 : 0;
      button.addEventListener("click", () => {
        const tab = button.dataset.tab as Tab;
        if (this.tab === tab) return;
        this.switchCard();
        this.tagFilter.close();
        this.tab = tab;
        for (const item of tabs) {
          item.setAttribute("aria-selected", String(item === button));
          item.tabIndex = item === button ? 0 : -1;
        }
        this.render();
        this.getGridScrollFrame()!.scrollTop = 0;
      });
      button.addEventListener("keydown", (event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== "ArrowRight" && key !== "ArrowLeft") return;
        event.preventDefault();
        const next =
          tabs[
            (index + (key === "ArrowRight" ? 1 : -1) + tabs.length) %
              tabs.length
          ];
        next.focus();
        next.click();
      });
    }
    this.win.addEventListener("close", (event) => {
      if (!this.pending.size || this.closing) return;
      event.preventDefault();
      void this.finishClose();
    });
    this.observerID = Zotero.Notifier.registerObserver(
      {
        notify: (event, _type, ids) => {
          if (event === "modify" || event === "trash" || event === "delete") {
            this.updateRecords(ids.map(Number));
          }
        },
      },
      ["item"],
      "figure-overview",
    );
    setAction(this.getRefreshButton(), "overview-refresh");
    setAction(this.getExpandAllButton(), "overview-expand-all");
    setAction(this.getCollapseAllButton(), "overview-collapse-all");
    this.getRefreshButton().addEventListener("click", () => {
      void this.reload({ forceRefresh: true });
    });
    this.getSizeInput().addEventListener("input", () => {
      const value = Number(this.getSizeInput().value);
      if (this.tab !== "image") {
        const width = clampCardWidth(value, this.cardWidths[this.tab]);
        this.cardWidths[this.tab] = width;
        setPref(this.tab === "text" ? "textCardWidth" : "noteCardWidth", width);
        this.getGrid().style.setProperty("--content-card-width", `${width}px`);
        this.fillVisibleCards();
        return;
      }
      this.filters.thumbnailSize = clampThumbnailSize(value);
      setPref("thumbnailSize", this.filters.thumbnailSize);
      this.hideHoverPreview();
      this.getGrid().style.setProperty(
        "--content-card-width",
        `${this.filters.thumbnailSize}px`,
      );
    });
    this.getExpandAllButton().addEventListener("click", () => {
      this.collectionTreeState = expandAllCollectionNodes(this.sections);
      this.saveCollectionState();
      this.renderCollections();
    });
    this.getCollapseAllButton().addEventListener("click", () => {
      this.collectionTreeState = createCollapsedCollectionTreeState();
      this.saveCollectionState();
      this.renderCollections();
    });
    await this.reload();
  }

  teardown() {
    this.hideHoverPreview();
    this.formatToolbar.destroy();
    this.loadVersion++;
    if (this.observerID) Zotero.Notifier.unregisterObserver(this.observerID);
    void this.flush();
    this.resetLazyImageLoading();
    this.getGrid().replaceChildren();
  }

  async flush() {
    await Promise.all(Array.from(this.pending, (editor) => editor.flush()));
    return !this.pending.size;
  }

  private async finishClose() {
    this.closing = true;
    if (
      (await this.flush()) ||
      this.win.confirm(getString("overview-discard"))
    ) {
      this.win.close();
    }
    this.closing = false;
  }

  private initSortMenu() {
    const sort = this.getElement<HTMLButtonElement>("overview-sort");
    const menu = this.getElement<HTMLElement>("overview-sort-menu");
    const label = getString("overview-sort");
    menu.setAttribute("aria-label", label);
    const savedOrder = getPref("sortOrder");
    this.sortOrder =
      SORT_ORDERS.find((order) => order === savedOrder) ?? SORT_ORDERS[0];
    const update = () => {
      sort.dataset.order = this.sortOrder;
      sort.title = `${label} · ${getString(`overview-sort-${this.sortOrder}`)}`;
      sort.setAttribute("aria-label", sort.title);
      for (const option of menu.querySelectorAll("button")) {
        option.setAttribute(
          "aria-pressed",
          String(option.value === this.sortOrder),
        );
      }
    };
    for (const order of SORT_ORDERS) {
      const option = createHTMLElement(this.win, "button");
      option.type = "button";
      option.value = order;
      option.textContent = getString(`overview-sort-${order}`);
      option.addEventListener("click", async (event) => {
        menu.hidePopover();
        // Keep keyboard navigation on the trigger without leaving a focus
        // ring after a pointer selection, including native popover refocus.
        if ((event as MouseEvent).detail === 0) sort.focus();
        else sort.blur();
        if (order === this.sortOrder) return;
        this.switchCard();
        if (!(await this.flush())) return;
        this.sortOrder = order;
        setPref("sortOrder", order);
        update();
        this.render();
        this.getGridScrollFrame()!.scrollTop = 0;
      });
      menu.append(option);
    }
    update();
    menu.addEventListener("toggle", () => {
      if (!menu.matches(":popover-open")) return;
      this.tagFilter.close();
      const rect = sort.getBoundingClientRect();
      menu.style.left = `${Math.max(6, Math.min(rect.left, this.win.innerWidth - menu.offsetWidth - 6))}px`;
      menu.style.top = `${rect.bottom + 8}px`;
      menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
    });
  }

  private updateRecords(ids: number[]) {
    let redraw = false;
    let tagsChanged = false;
    for (const id of ids) {
      const figure = this.records.find((record) => record.id === id);
      const text = this.textRecords.find((record) => record.id === id);
      const note = this.notes.find((record) => record.id === id);
      if (!figure && !text && !note) continue;
      const item = Zotero.Items.get(id);
      const previousTags = this.tags.get(id) ?? [];
      const tags =
        item && !item.deleted ? item.getTags().map(({ tag }) => tag) : [];
      if (
        tags.length !== previousTags.length ||
        tags.some((tag, i) => tag !== previousTags[i])
      ) {
        this.tags.set(id, tags);
        if (this.tab === (figure ? "image" : text ? "text" : "notes")) {
          tagsChanged = true;
          const selected = this.selectedTags[this.tab];
          redraw ||=
            matchesTags(previousTags, selected) !== matchesTags(tags, selected);
        }
      }
      if (item && !item.deleted) this.actions.get(id)?.refresh();
      if (figure) {
        clearFigureAnnotationCache();
        if (!item || item.deleted || item.annotationIsExternal) {
          this.records = this.records.filter((record) => record !== figure);
          this.editors.delete(id);
          redraw ||= this.tab === "image";
        } else {
          figure.dateAdded = item.dateAdded || "";
          figure.dateModified = item.dateModified || "";
          figure.comment = item.annotationComment || "";
          this.editors.get(id)?.[0]?.updateField(figure);
        }
      }
      if (note) {
        const next = item && readNoteRecord(item);
        const editors = this.editors.get(id) ?? [];
        if (next && next.editable === note.editable) {
          Object.assign(note, next);
          for (const editor of editors) editor.updateField(next);
          const title = this.actions
            .get(id)
            ?.element.closest(".note-card")
            ?.querySelector(".figure-title");
          if (title)
            title.textContent = note.title || getString("overview-untitled");
        } else if (!editors.some((editor) => this.pending.has(editor))) {
          this.editors.delete(id);
          this.notes = this.notes.filter((record) => record !== note);
          if (next) this.notes.push(next);
          redraw ||= this.tab === "notes";
        }
      }
      if (text) {
        const next = item && readTextRecord(item);
        const editors = this.editors.get(id) || [];
        if (next && next.editable === text.editable) {
          Object.assign(text, next);
          for (const editor of editors) editor.updateField(next);
        } else if (!editors.some((editor) => this.pending.has(editor))) {
          this.editors.delete(id);
          this.textRecords = this.textRecords.filter(
            (record) => record !== text,
          );
          if (next) this.textRecords.push(next);
          redraw ||= this.tab === "text";
        }
      }
    }
    if (redraw) this.render();
    else if (tagsChanged) this.updateTagFilter();
  }

  private async reload(options: { forceRefresh?: boolean } = {}) {
    const version = ++this.loadVersion;
    this.hideHoverPreview();
    this.getStatus().textContent = getString("overview-loading");
    try {
      if (!(await this.flush())) {
        this.getStatus().textContent = getString("overview-unsaved");
        return;
      }
      const [records, textRecords, notes] = await Promise.all([
        collectFigureAnnotations(options),
        collectTextAnnotations(),
        collectNotes(),
      ]);
      if (version !== this.loadVersion || this.win.closed) return;
      // A new edit may have started during the asynchronous library scan.
      if (this.pending.size) {
        this.getStatus().textContent = getString("overview-unsaved");
        return;
      }
      this.records = records.map((record) => ({
        ...record,
        type: "image",
        text: "",
        editable: canEditAnnotation(Zotero.Items.get(record.id)),
      }));
      this.textRecords = textRecords;
      this.notes = notes;
      this.tags.clear();
      for (const record of [...records, ...textRecords, ...notes]) {
        this.tags.set(
          record.id,
          Zotero.Items.get(record.id)
            .getTags()
            .map(({ tag }) => tag),
        );
      }
      this.editors.clear();
      this.activeCard = undefined;
      this.sections = getCollectionTreeSections([
        ...records,
        ...textRecords,
        ...notes,
      ]);
      this.colors.image = new Set(getAvailableColors(records));
      this.colors.text = new Set(getAvailableColors(textRecords));
      const { excluded, expanded } = readCollectionState(
        getPref("collectionState"),
      );
      this.collectionTreeState.expandedCollectionKeys = expanded;
      this.libraries = new Set(
        this.sections
          .map((section) => section.key)
          .filter((key) => !excluded.has(key)),
      );
      this.filters = createDefaultOverviewFilters(records);
      this.filters.thumbnailSize = clampThumbnailSize(getPref("thumbnailSize"));
      for (const key of getAllCollectionKeys(this.sections)) {
        if (excluded.has(key)) this.filters.selectedCollectionKeys.delete(key);
        else this.filters.selectedCollectionKeys.add(key);
      }
      this.render();
    } catch (error) {
      if (version !== this.loadVersion) return;
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      this.getStatus().textContent = getString("overview-load-failed");
    }
  }

  private updateTagFilter() {
    const matchesScope = (record: AnnotationRecord | NoteRecord) =>
      this.libraries.has(`library:${record.libraryID}`) &&
      recordMatchesOverviewFilters(record, this.filters);
    const records =
      this.tab === "image"
        ? this.records
        : this.tab === "text"
          ? this.textRecords
          : this.notes;
    const selectedTags = this.selectedTags[this.tab];
    const scoped = records.filter(matchesScope);
    this.tagFilter.update(
      scoped.map(({ id }) => this.tags.get(id) ?? []),
      selectedTags,
    );
    return scoped.filter(({ id }) =>
      matchesTags(this.tags.get(id) ?? [], selectedTags),
    );
  }

  private render() {
    this.hideHoverPreview();
    void this.flush();
    this.filters.selectedColors = this.colors[this.tab];
    const records =
      this.tab === "image"
        ? this.records
        : this.tab === "text"
          ? this.textRecords
          : this.notes;
    const grid = this.getGrid();
    grid.dataset.tab = this.tab;
    const slider = this.getSizeInput();
    const isImage = this.tab === "image";
    slider.min = String(isImage ? 140 : MIN_CARD_WIDTH);
    slider.max = String(isImage ? 420 : MAX_CARD_WIDTH);
    slider.closest("label")!.querySelector("span")!.textContent = getString(
      "overview-card-width",
    );
    slider.value = String(
      this.tab === "image"
        ? this.filters.thumbnailSize
        : this.cardWidths[this.tab],
    );
    grid.style.setProperty("--content-card-width", `${slider.value}px`);
    (this.getColors().parentElement as HTMLElement).hidden =
      this.tab === "notes";

    this.renderColors();
    this.renderCollections();
    const visible = sortOverviewRecords(this.updateTagFilter(), this.sortOrder);
    this.resetLazyImageLoading();
    this.actions.clear();
    grid.replaceChildren();
    if (this.tab === "image") {
      this.renderCards(visible as AreaRecord[]);
    } else {
      this.renderContentCards(visible as (TextRecord | NoteRecord)[]);
    }
    const shown = grid.childElementCount;
    this.getStatus().textContent = !shown ? getString("overview-empty") : "";
    this.getCount().textContent = getString("overview-count", {
      args: { shown, total: records.length },
    });
  }

  private renderColors() {
    const container = this.getColors();
    container.replaceChildren();
    if (this.tab === "notes") return;
    for (const color of getAvailableColors(
      this.tab === "image" ? this.records : this.textRecords,
    )) {
      const chip = createHTMLElement(this.win, "button");
      chip.className = "figure-color-chip";
      chip.type = "button";
      chip.style.setProperty("--chip-color", color);
      chip.setAttribute(
        "aria-pressed",
        String(this.filters.selectedColors.has(color)),
      );
      chip.title = getString("overview-toggle-color", { args: { color } });
      chip.setAttribute("aria-label", chip.title);
      chip.addEventListener("click", () => {
        toggleSetValue(this.filters.selectedColors, color);
        this.render();
      });
      container.append(chip);
    }
  }

  private saveCollectionState() {
    const excluded = [
      ...this.sections
        .map((section) => section.key)
        .filter((key) => !this.libraries.has(key)),
      ...getAllCollectionKeys(this.sections).filter(
        (key) => !this.filters.selectedCollectionKeys.has(key),
      ),
    ];
    setPref(
      "collectionState",
      JSON.stringify({
        excluded,
        expanded: [...this.collectionTreeState.expandedCollectionKeys],
      }),
    );
  }

  private renderCollections() {
    const container = this.getCollections();
    container.replaceChildren();
    for (const section of this.sections) {
      const sectionElement = createHTMLElement(this.win, "section");
      if (section.label.trim()) {
        const title = createHTMLElement(this.win, "label");
        title.className = "figure-library-title";
        const checkbox = createHTMLElement(this.win, "input");
        checkbox.type = "checkbox";
        checkbox.checked = this.libraries.has(section.key);
        checkbox.addEventListener("change", () => {
          toggleSetValue(this.libraries, section.key);
          this.saveCollectionState();
          this.render();
        });
        title.append(checkbox, section.label);
        sectionElement.append(title);
      }
      for (const node of section.children) {
        this.appendCollectionNode(sectionElement, node, 0);
      }
      container.append(sectionElement);
    }
  }

  private appendCollectionNode(
    container: Element,
    node: CollectionTreeNode,
    depth: number,
  ) {
    const row = createHTMLElement(this.win, "div");
    row.className = "figure-collection-node";
    row.style.setProperty("--depth", String(depth));

    const checkbox = createHTMLElement(this.win, "input");
    checkbox.type = "checkbox";
    checkbox.checked = this.filters.selectedCollectionKeys.has(node.key);
    checkbox.addEventListener("change", () => {
      const keys = [node.key, ...getDescendantKeys(node)];
      for (const key of keys) {
        if (checkbox.checked) {
          this.filters.selectedCollectionKeys.add(key);
        } else {
          this.filters.selectedCollectionKeys.delete(key);
        }
      }
      this.saveCollectionState();
      this.render();
    });

    const label = createHTMLElement(this.win, "label");
    checkbox.id = `overview-${node.key}`;
    label.htmlFor = checkbox.id;
    label.textContent = node.label;
    const disclosure = this.createDisclosureButton(node);
    row.append(disclosure, checkbox, label);
    container.append(row);

    if (this.collectionTreeState.expandedCollectionKeys.has(node.key)) {
      for (const child of node.children) {
        this.appendCollectionNode(container, child, depth + 1);
      }
    }
  }

  private createDisclosureButton(node: CollectionTreeNode) {
    const button = createHTMLElement(this.win, "button");
    button.className = "figure-disclosure";
    button.type = "button";
    if (!node.children.length) {
      button.disabled = true;
      return button;
    }

    const expanded = this.collectionTreeState.expandedCollectionKeys.has(
      node.key,
    );
    button.title = getString(
      expanded ? "overview-collapse" : "overview-expand",
    );
    button.setAttribute("aria-label", `${button.title} ${node.label}`);
    button.setAttribute("aria-expanded", String(expanded));
    button.addEventListener("click", () => {
      if (expanded) {
        this.collectionTreeState.expandedCollectionKeys.delete(node.key);
      } else {
        this.collectionTreeState.expandedCollectionKeys.add(node.key);
      }
      this.saveCollectionState();
      this.renderCollections();
    });
    return button;
  }

  private renderCards(records: AreaRecord[]) {
    this.imageObserver = this.createImageObserver();
    const grid = this.getGrid();
    let eagerImageCount = 0;

    for (const record of records) {
      const card = createHTMLElement(this.win, "article");
      card.className = "overview-card figure-card";
      this.appendAnnotationHeader(card, record);
      card.tabIndex = 0;
      card.addEventListener("dblclick", (event) => {
        if (
          (event.target as Element).closest(
            ".card-actions,button,.annotation-field",
          )
        )
          return;
        void this.openRecord(record);
      });
      card.addEventListener("keydown", (event) => {
        if (event.target === card && (event as KeyboardEvent).key === "Enter") {
          void this.openRecord(record);
        }
      });

      const imageWrap = createHTMLElement(this.win, "div");
      imageWrap.className = "figure-image-wrap";
      // Reserve space before lazy loading so the columns stay stable.
      if (record.imageHeightRatio)
        imageWrap.style.aspectRatio = `1 / ${record.imageHeightRatio}`;
      if (record.imageURI) {
        const image = createHTMLElement(this.win, "img");
        image.draggable = false;
        image.alt = record.topLevelTitle;
        if (!record.imageHeightRatio) {
          image.addEventListener("load", () => {
            if (image.naturalWidth && image.naturalHeight)
              imageWrap.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
          });
        }
        this.configureLazyImage(
          image,
          record.imageURI,
          eagerImageCount < INITIAL_EAGER_IMAGE_COUNT,
        );
        eagerImageCount += 1;
        image.addEventListener("error", () => {
          this.hideHoverPreview();
          imageWrap.replaceChildren(this.createMissingImageMessage());
        });
        imageWrap.addEventListener("mouseenter", () => {
          this.loadLazyImage(image);
          this.scheduleHoverPreview(image, record);
        });
        imageWrap.addEventListener("mouseleave", () => {
          if (!this.hoverPreviewElement) {
            this.clearHoverPreviewTimer();
          }
        });
        imageWrap.append(image);
      } else {
        imageWrap.append(this.createMissingImageMessage());
      }

      card.append(imageWrap);
      this.appendAnnotationFields(card, record);
      this.appendActions(card, record);
      grid.append(card);
    }
  }

  private renderContentCards(records: (TextRecord | NoteRecord)[]) {
    const grid = this.getGrid();
    for (const [index, record] of records.entries()) {
      const card = createHTMLElement(this.win, "article");
      grid.append(card);
      if (
        index >= INITIAL_EAGER_CARD_COUNT &&
        index < records.length - FINAL_EAGER_CARD_COUNT
      ) {
        card.className = "overview-card pending-card";
        this.pendingCards.set(card, record);
      } else {
        this.fillCard(card, record);
      }
    }
    this.fillVisibleCards();
  }

  private fillVisibleCards() {
    if (!this.pendingCards.size) return;
    const frame = this.getGridScrollFrame()!.getBoundingClientRect();
    const visible: HTMLElement[] = [];
    // Measure before inserting content so a card changing height cannot
    // shift subsequent cards out of the current scroll range.
    for (const card of this.pendingCards.keys()) {
      const rect = card.getBoundingClientRect();
      if (rect.top <= frame.bottom + 640 && rect.bottom >= frame.top - 640) {
        visible.push(card);
      }
    }
    for (const card of visible) {
      const record = this.pendingCards.get(card)!;
      this.pendingCards.delete(card);
      this.fillCard(card, record);
    }
  }

  private fillCard(card: HTMLElement, record: TextRecord | NoteRecord) {
    if ("type" in record) this.createTextCard(card, record);
    else this.createNoteCard(card, record);
    this.appendActions(card, record);
  }

  private switchCard(next?: CardEditor[]) {
    if (this.activeCard === next) return;
    const previous = this.activeCard;
    this.activeCard = next;
    this.formatToolbar.hide();
    for (const editor of previous ?? []) editor.setEditing(false);
  }

  private appendActions(
    card: HTMLElement,
    record: AnnotationRecord | NoteRecord,
  ) {
    // Capture clicks even on controls that stop propagation. Keep both fields
    // open within one card and let the floating toolbar retain its selection.
    const activate = () => this.switchCard(this.editors.get(record.id));
    card.addEventListener("click", activate, true);
    card.addEventListener("focusin", activate, true);
    const actions = new CardActions(this.win, record, async () => {
      const editors = this.editors.get(record.id) ?? [];
      await Promise.all(editors.map((editor) => editor.flush()));
      return !editors.some((editor) => this.pending.has(editor));
    });
    this.actions.set(record.id, actions);
    card.append(actions.element);
  }

  private copyButton(record: AnnotationRecord | NoteRecord) {
    const button = action(this.win, "overview-copy", async () => {
      button.disabled = true;
      try {
        const fields = this.editors
          .get(record.id)
          ?.map((editor) => editor.getValue());
        await copyCard(this.win, record, fields);
        setAction(button, "overview-copied");
        this.win.setTimeout(() => setAction(button, "overview-copy"), 1200);
      } catch (error) {
        Zotero.logError(
          error instanceof Error ? error : new Error(String(error)),
        );
        this.getStatus().textContent = getString("overview-copy-failed");
      } finally {
        button.disabled = false;
      }
    });
    return button;
  }

  private appendAnnotationHeader(
    card: HTMLElement,
    record: TextRecord | AreaRecord,
  ) {
    card.style.setProperty("--annotation-color", record.color);
    const header = createHTMLElement(this.win, "header");
    const title = createHTMLElement(this.win, "div");
    title.className = "figure-title";
    title.textContent = record.topLevelTitle;
    title.title = record.topLevelTitle;
    const details = createHTMLElement(this.win, "span");
    details.className = "overview-details";
    details.textContent = [
      record.type !== "image" && getString(typeLabels[record.type]),
      record.pageLabel && `p. ${record.pageLabel}`,
      !record.editable && getString("overview-readonly"),
    ]
      .filter(Boolean)
      .join(" · ");
    const swatch = createHTMLElement(this.win, "span");
    swatch.className = "figure-swatch";
    header.append(
      swatch,
      title,
      details,
      action(
        this.win,
        "overview-source",
        () =>
          void this.openRecord(
            record.type === "image" ? record : { ...record, position: null },
          ),
      ),
      this.copyButton(record),
    );
    card.append(header);
  }

  private createTextCard(card: HTMLElement, record: TextRecord) {
    card.className = "overview-card text-card";
    this.appendAnnotationHeader(card, record);
    this.appendAnnotationFields(card, record);
  }

  private appendAnnotationFields(
    card: HTMLElement,
    record: EditableAnnotation,
  ) {
    let editors = this.editors.get(record.id);
    if (!editors) {
      editors = [];
      if (hasExcerpt(record.type)) {
        editors.push(
          new CardEditor(this.win, record, "annotationText", this.pending),
        );
      }
      editors.push(
        new CardEditor(this.win, record, "annotationComment", this.pending),
      );
      this.editors.set(record.id, editors);
    }
    for (const editor of editors) card.append(editor.element);
  }

  private createNoteCard(card: HTMLElement, note: NoteRecord) {
    card.className = "overview-card note-card";
    const header = createHTMLElement(this.win, "header");
    const title = createHTMLElement(this.win, "div");
    title.className = "figure-title";
    title.textContent = note.title || getString("overview-untitled");
    const open = () =>
      this.getMainWindow().ZoteroPane.openNote(note.id, { openInWindow: true });
    header.append(
      title,
      action(this.win, "overview-open-note", open),
      action(
        this.win,
        "overview-locate-note",
        () => void this.locateNote(note),
      ),
    );
    card.append(header);
    if (note.parentTitle) {
      const parent = createHTMLElement(this.win, "div");
      parent.className = "overview-details";
      parent.textContent = note.parentTitle;
      card.append(parent);
    }
    let editor = this.editors.get(note.id)?.[0];
    if (!editor) {
      editor = new CardEditor(this.win, note, "note", this.pending);
      this.editors.set(note.id, [editor]);
    }
    header.append(this.copyButton(note), editor.controls);
    card.append(editor.element);
    card.addEventListener("dblclick", (event) => {
      if (
        !(event.target as Element).closest("a,button,.card-actions,.note-field")
      ) {
        editor.setEditing(true);
      }
    });
  }

  private getMainWindow() {
    const owner = this.getOwnerWindow() as _ZoteroTypes.MainWindow | undefined;
    return owner && !owner.closed ? owner : Zotero.getMainWindow();
  }

  private async locateNote(note: NoteRecord) {
    try {
      const item = await Zotero.Items.getAsync(note.id);
      if (
        !item ||
        !item.isNote() ||
        item.key !== note.key ||
        item.deleted ||
        item.topLevelItem.deleted
      ) {
        throw new Error("Note is no longer available");
      }
      const win = this.getMainWindow();
      const selected = await win.ZoteroPane.selectItem(item.topLevelItem.id);
      if (selected === false)
        throw new Error("Could not select item in library");
      win.focus();
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      this.getStatus().textContent = getString("overview-open-failed");
    }
  }

  private createMissingImageMessage() {
    const message = createHTMLElement(this.win, "div");
    message.className = "figure-missing";
    message.textContent = getString("overview-image-missing");
    return message;
  }

  private configureLazyImage(
    image: HTMLImageElement,
    source: string,
    loadImmediately: boolean,
  ) {
    image.setAttribute("data-figure-src", source);
    image.setAttribute("loading", "lazy");
    image.setAttribute("decoding", "async");

    if (loadImmediately) {
      this.loadLazyImage(image);
      return;
    }

    if (this.imageObserver) {
      this.imageObserver.observe(image);
      return;
    }

    this.queueLazyImage(image);
  }

  private createImageObserver() {
    const Observer = this.win.IntersectionObserver;
    if (typeof Observer !== "function") {
      return null;
    }

    return new Observer(
      (entries: IntersectionObserverEntry[]) => {
        for (const entry of entries) {
          if (entry.isIntersecting || entry.intersectionRatio > 0) {
            this.loadLazyImage(entry.target as HTMLImageElement);
          }
        }
      },
      {
        root: this.getGridScrollFrame(),
        rootMargin: LAZY_IMAGE_ROOT_MARGIN,
      },
    );
  }

  private loadLazyImage(image: HTMLImageElement) {
    const source = image.getAttribute("data-figure-src");
    if (!source) {
      return;
    }

    image.removeAttribute("data-figure-src");
    this.imageObserver?.unobserve(image);
    image.src = source;
  }

  private queueLazyImage(image: HTMLImageElement) {
    this.lazyImageQueue.push(image);
    this.scheduleLazyImageQueue();
  }

  private scheduleLazyImageQueue() {
    if (this.lazyImageQueueTimer !== null) {
      return;
    }

    this.lazyImageQueueTimer = this.win.setTimeout(() => {
      this.lazyImageQueueTimer = null;
      const batch = this.lazyImageQueue.splice(
        0,
        LAZY_IMAGE_FALLBACK_BATCH_SIZE,
      );
      for (const image of batch) {
        this.loadLazyImage(image);
      }
      if (this.lazyImageQueue.length) {
        this.scheduleLazyImageQueue();
      }
    }, LAZY_IMAGE_FALLBACK_DELAY_MS);
  }

  private resetLazyImageLoading() {
    this.pendingCards.clear();
    this.imageObserver?.disconnect();
    this.imageObserver = null;
    this.lazyImageQueue = [];
    if (this.lazyImageQueueTimer !== null) {
      this.win.clearTimeout(this.lazyImageQueueTimer);
      this.lazyImageQueueTimer = null;
    }
  }

  private scheduleHoverPreview(
    image: HTMLImageElement,
    record: FigureAnnotationRecord,
  ) {
    this.hideHoverPreview();
    this.hoverPreviewTimer = this.win.setTimeout(() => {
      this.hoverPreviewTimer = null;
      this.showHoverPreview(image, record);
    }, HOVER_PREVIEW_DELAY_MS);
  }

  private showHoverPreview(
    sourceImage: HTMLImageElement,
    record: FigureAnnotationRecord,
  ) {
    const sourceRect = sourceImage.getBoundingClientRect();
    const previewSize = getHoverPreviewSize(this.win, sourceImage, sourceRect);
    const previewHost = this.getHoverPreviewHost();
    if (!previewSize || !previewHost) {
      return;
    }

    const preview = createHTMLElement(this.win, "div");
    preview.className = "figure-hover-preview";

    const previewImage = createHTMLElement(this.win, "img");
    previewImage.src = sourceImage.currentSrc || sourceImage.src;
    previewImage.alt = record.topLevelTitle;
    previewImage.draggable = false;
    previewImage.style.width = `${previewSize.width}px`;
    previewImage.style.height = `${previewSize.height}px`;

    preview.addEventListener("mouseleave", () => {
      this.hideHoverPreview();
    });
    preview.addEventListener("dblclick", () => {
      void this.openRecord(record);
    });
    preview.append(previewImage);
    previewHost.append(preview);

    this.hoverPreviewElement = preview;
    this.hoverPreviewImage = previewImage;
    this.positionHoverPreview(preview, sourceRect, previewSize);
  }

  private getHoverPreviewHost() {
    return (
      this.win.document.body ??
      this.win.document.getElementById("zotero-figure-overview-root")
    );
  }

  private positionHoverPreview(
    preview: HTMLElement,
    sourceRect: DOMRect,
    previewSize: HoverPreviewSize,
  ) {
    const position = getHoverPreviewPosition(this.win, sourceRect, previewSize);
    preview.style.left = `${position.left}px`;
    preview.style.top = `${position.top}px`;
  }

  private hideHoverPreview() {
    this.clearHoverPreviewTimer();
    this.hoverPreviewElement?.remove();
    this.hoverPreviewElement = null;
    this.hoverPreviewImage = null;
  }

  private clearHoverPreviewTimer() {
    if (this.hoverPreviewTimer === null) {
      return;
    }
    this.win.clearTimeout(this.hoverPreviewTimer);
    this.hoverPreviewTimer = null;
  }

  private async openRecord(record: AnnotationRecord) {
    try {
      await openFigureInReader(record, undefined, this.getOwnerWindow());
    } catch (error) {
      Zotero.logError(
        error instanceof Error ? error : new Error(String(error)),
      );
      this.getStatus().textContent = getString("overview-open-failed");
    }
  }

  private getRefreshButton() {
    return this.getElement<HTMLButtonElement>("zotero-figure-overview-refresh");
  }

  private getExpandAllButton() {
    return this.getElement<HTMLButtonElement>(
      "zotero-figure-overview-expand-all",
    );
  }

  private getCollapseAllButton() {
    return this.getElement<HTMLButtonElement>(
      "zotero-figure-overview-collapse-all",
    );
  }

  private getCollections() {
    return this.getElement<HTMLElement>("zotero-figure-overview-collections");
  }

  private getColors() {
    return this.getElement<HTMLElement>("zotero-figure-overview-colors");
  }

  private getSizeInput() {
    return this.getElement<HTMLInputElement>("zotero-figure-overview-size");
  }

  private getCount() {
    return this.getElement<HTMLElement>("zotero-figure-overview-count");
  }

  private getStatus() {
    return this.getElement<HTMLElement>("zotero-figure-overview-status");
  }

  private getGrid() {
    return this.getElement<HTMLElement>("zotero-figure-overview-grid");
  }

  private getGridScrollFrame() {
    return this.getGrid().parentElement;
  }

  private getElement<T extends HTMLElement>(id: string) {
    const element = this.win.document.getElementById(id);
    if (!element) {
      throw new Error(`Missing overview element: ${id}`);
    }
    return element as T;
  }
}

export async function initializeOverviewWindow(
  win: Window,
  getOwnerWindow: () => Window | undefined,
) {
  const controller = new OverviewController(win, getOwnerWindow);
  (
    win as Window & { __figureOverviewController?: OverviewController }
  ).__figureOverviewController = controller;
  await controller.init();
}

export function teardownOverviewWindow(win: Window) {
  const state = win as Window & {
    __figureOverviewController?: OverviewController;
  };
  state.__figureOverviewController?.teardown();
  delete state.__figureOverviewController;
}

export async function flushOverviewWindow(win: Window) {
  const state = win as Window & {
    __figureOverviewController?: OverviewController;
  };
  await state.__figureOverviewController?.flush();
}

function getCollectionTreeSections(records: (AnnotationRecord | NoteRecord)[]) {
  const sections: CollectionTreeSection[] = [];
  for (const library of Zotero.Libraries.getAll()) {
    if (library.libraryType === "feed") {
      continue;
    }
    const roots = sortCollectionTreeNodes(
      Zotero.Collections.getByLibrary(library.id, false).map((collection) =>
        buildCollectionNode(collection),
      ),
    );
    sections.push({
      key: `library:${library.id}`,
      label: library.name,
      children: roots,
    });
  }

  if (records.some((record) => !record.collectionIDs.length)) {
    sections.push({
      key: "special",
      label: "",
      children: [
        {
          key: UNCATEGORIZED_COLLECTION_KEY,
          label: getString("overview-uncategorized"),
          children: [],
        },
      ],
    });
  }

  return sections;
}

function buildCollectionNode(
  collection: Zotero.Collection,
): CollectionTreeNode {
  return {
    key: `${COLLECTION_KEY_PREFIX}${collection.id}`,
    label: collection.name,
    children: sortCollectionTreeNodes(
      collection
        .getChildCollections(false, false)
        .map((child) => buildCollectionNode(child)),
    ),
  };
}

function getAllCollectionKeys(sections: CollectionTreeSection[]) {
  return sections.flatMap((section) =>
    section.children.flatMap((node) => [node.key, ...getDescendantKeys(node)]),
  );
}

function toggleSetValue(set: Set<string>, value: string) {
  if (set.has(value)) {
    set.delete(value);
  } else {
    set.add(value);
  }
}

function createHTMLElement<K extends keyof HTMLElementTagNameMap>(
  win: Window,
  tagName: K,
) {
  return win.document.createElementNS(
    XHTML_NAMESPACE,
    tagName,
  ) as HTMLElementTagNameMap[K];
}

interface HoverPreviewSize {
  width: number;
  height: number;
}

interface HoverPreviewPosition {
  left: number;
  top: number;
}

function getHoverPreviewSize(
  win: Window,
  sourceImage: HTMLImageElement,
  sourceRect: DOMRect,
) {
  const aspectRatio = getHoverPreviewAspectRatio(sourceImage, sourceRect);
  if (!aspectRatio) {
    return null;
  }

  const availableWidth = Math.max(1, win.innerWidth - HOVER_PREVIEW_MARGIN * 2);
  const availableHeight = Math.max(
    1,
    win.innerHeight - HOVER_PREVIEW_MARGIN * 2,
  );
  const targetWidth = Math.min(
    availableWidth,
    Math.max(1, win.innerWidth * HOVER_PREVIEW_VIEWPORT_RATIO),
  );
  const targetHeight = Math.min(
    availableHeight,
    Math.max(1, win.innerHeight * HOVER_PREVIEW_VIEWPORT_RATIO),
  );
  const targetAspectRatio = targetWidth / targetHeight;

  if (aspectRatio > targetAspectRatio) {
    return {
      width: Math.round(targetWidth),
      height: Math.max(1, Math.round(targetWidth / aspectRatio)),
    };
  }

  return {
    width: Math.max(1, Math.round(targetHeight * aspectRatio)),
    height: Math.round(targetHeight),
  };
}

function getHoverPreviewAspectRatio(
  sourceImage: HTMLImageElement,
  sourceRect: DOMRect,
) {
  if (sourceImage.naturalWidth > 0 && sourceImage.naturalHeight > 0) {
    return sourceImage.naturalWidth / sourceImage.naturalHeight;
  }
  if (sourceRect.width > 0 && sourceRect.height > 0) {
    return sourceRect.width / sourceRect.height;
  }
  return null;
}

function getHoverPreviewPosition(
  win: Window,
  sourceRect: DOMRect,
  previewSize: HoverPreviewSize,
): HoverPreviewPosition {
  const candidates = getHoverPreviewCandidates(sourceRect, previewSize);
  const maxLeft = win.innerWidth - previewSize.width - HOVER_PREVIEW_MARGIN;
  const maxTop = win.innerHeight - previewSize.height - HOVER_PREVIEW_MARGIN;

  for (const candidate of candidates) {
    if (
      candidate.left >= HOVER_PREVIEW_MARGIN &&
      candidate.top >= HOVER_PREVIEW_MARGIN &&
      candidate.left <= maxLeft &&
      candidate.top <= maxTop
    ) {
      return candidate;
    }
  }

  return {
    left: clamp(
      sourceRect.left + sourceRect.width / 2 - previewSize.width / 2,
      HOVER_PREVIEW_MARGIN,
      maxLeft,
    ),
    top: clamp(
      sourceRect.top + sourceRect.height / 2 - previewSize.height / 2,
      HOVER_PREVIEW_MARGIN,
      maxTop,
    ),
  };
}

function getHoverPreviewCandidates(
  sourceRect: DOMRect,
  previewSize: HoverPreviewSize,
): HoverPreviewPosition[] {
  const centeredTop =
    sourceRect.top + sourceRect.height / 2 - previewSize.height / 2;
  const centeredLeft =
    sourceRect.left + sourceRect.width / 2 - previewSize.width / 2;

  return [
    {
      left: sourceRect.right + HOVER_PREVIEW_MARGIN,
      top: centeredTop,
    },
    {
      left: sourceRect.left - previewSize.width - HOVER_PREVIEW_MARGIN,
      top: centeredTop,
    },
    {
      left: centeredLeft,
      top: sourceRect.bottom + HOVER_PREVIEW_MARGIN,
    },
    {
      left: centeredLeft,
      top: sourceRect.top - previewSize.height - HOVER_PREVIEW_MARGIN,
    },
  ];
}

function clamp(value: number, min: number, max: number) {
  if (max < min) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}
