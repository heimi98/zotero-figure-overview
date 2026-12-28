import { getString } from "../utils/locale";

const icons = {
  "overview-refresh": "refresh",
  "overview-show-sidebar": "preview-show",
  "overview-hide-sidebar": "preview-hide",
  "overview-copy": "duplicate",
  "overview-copied": "tick",
  "overview-expand-all": "expand-all",
  "overview-collapse-all": "collapse-others",
  "overview-source": "location",
  "overview-locate-note": "location",
  "overview-open-note": "note",
  "overview-edit": "edit",
  "overview-done": "tick",
  "overview-undo": "restore",
  "overview-redo": "restore",
  "overview-add-tag": "tag",
  "overview-filter-tags": "tag",
  "overview-clear-tags": "cross",
  "overview-save-tag": "tick",
  "overview-delete": "trash",
  "overview-retry": "refresh",
  "overview-keep": "document-accept",
  "overview-reload": "restore",
} as const;

type Action = keyof typeof icons;

export function setAction(button: HTMLButtonElement, label: Action) {
  const name = getString(label);
  button.title = name;
  button.setAttribute("aria-label", name);
  button.dataset.icon = icons[label];
  button.style.setProperty(
    "--icon",
    `url("chrome://zotero/skin/16/universal/${icons[label]}.svg")`,
  );
}

export function action(win: Window, label: Action, run: () => void) {
  const button = win.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "button",
  ) as HTMLButtonElement;
  button.type = "button";
  button.className = "figure-button figure-button-compact";
  setAction(button, label);
  button.addEventListener("click", run);
  return button;
}
