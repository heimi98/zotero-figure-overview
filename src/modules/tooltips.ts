// The overview is a XUL window. HTML title attributes alone do not reliably
// display tooltips here, including on the floating formatting toolbar.
export function installTooltips(win: Window) {
  const doc = win.document;
  const tip = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "div",
  ) as HTMLElement;
  tip.className = "overview-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  doc.documentElement!.append(tip);
  let timer: number | undefined;
  const hide = () => {
    win.clearTimeout(timer);
    tip.hidden = true;
  };
  const show = (event: Event) => {
    hide();
    const button = (event.target as Element).closest(
      "button[title]",
    ) as HTMLElement | null;
    if (!button) return;
    timer = win.setTimeout(() => {
      if (
        !button.isConnected ||
        !button.title ||
        !button.getClientRects()?.length
      )
        return;
      tip.textContent = button.title;
      tip.hidden = false;
      const rect = button.getBoundingClientRect();
      // Keep the tooltip clear of the other rows of the expanded toolbar.
      const bounds =
        button.closest(".format-toolbar")?.getBoundingClientRect() ?? rect;
      const left = rect.left + (rect.width - tip.offsetWidth) / 2;
      const below = bounds.bottom + 6;
      const above = bounds.top - tip.offsetHeight - 6;
      const maxTop = win.innerHeight - tip.offsetHeight - 6;
      const top =
        below <= maxTop &&
        (above < 6 || rect.bottom - bounds.top >= bounds.bottom - rect.top)
          ? below
          : above;
      tip.style.left = `${Math.max(6, Math.min(left, win.innerWidth - tip.offsetWidth - 6))}px`;
      tip.style.top = `${Math.max(6, Math.min(top, maxTop))}px`;
    }, 300);
  };
  doc.addEventListener("pointerover", show);
  doc.addEventListener("pointerout", hide);
  doc.addEventListener("focusin", show);
  doc.addEventListener("focusout", hide);
  doc.addEventListener("click", hide, true);
  doc.addEventListener("scroll", hide, true);
  win.addEventListener("resize", hide);
  win.addEventListener("blur", hide);
}
