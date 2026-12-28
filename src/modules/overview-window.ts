import { config } from "../../package.json";
import {
  initializeOverviewWindow,
  flushOverviewWindow,
  teardownOverviewWindow,
} from "./overviewScript";

let overviewWindow: Window | null = null;
let ownerWindow: Window | undefined;
const initializedWindows = new WeakSet<Window>();
const initializingWindows = new WeakSet<Window>();

export function openOverviewWindow(
  parentWindow: Window = Zotero.getMainWindow(),
) {
  ownerWindow = parentWindow;
  if (overviewWindow && !overviewWindow.closed) {
    overviewWindow.focus();
    return overviewWindow;
  }

  overviewWindow = parentWindow.openDialog(
    `chrome://${config.addonRef}/content/overview.xhtml`,
    `${config.addonRef}-overview`,
    "chrome,resizable,centerscreen,width=1180,height=780",
  ) as Window;
  attachOverviewWindowListeners(overviewWindow);
  return overviewWindow;
}

export async function onOverviewWindowLoad(win: Window) {
  if (initializedWindows.has(win) || initializingWindows.has(win)) {
    return;
  }

  initializingWindows.add(win);
  overviewWindow = win;
  try {
    await initializeOverviewWindow(win, () => ownerWindow);
    initializedWindows.add(win);
  } catch (error) {
    Zotero.logError(error instanceof Error ? error : new Error(String(error)));
  } finally {
    initializingWindows.delete(win);
  }
}

export function onOverviewWindowUnload(win: Window) {
  if (initializedWindows.has(win) || initializingWindows.has(win)) {
    teardownOverviewWindow(win);
    initializedWindows.delete(win);
  }
  if (overviewWindow === win) {
    overviewWindow = null;
    ownerWindow = undefined;
  }
}

export async function closeOverviewWindow() {
  if (overviewWindow && !overviewWindow.closed) {
    const win = overviewWindow;
    await flushOverviewWindow(win);
    win.close();
  }
  overviewWindow = null;
  ownerWindow = undefined;
}

function attachOverviewWindowListeners(win: Window) {
  win.addEventListener("load", () => void onOverviewWindowLoad(win), {
    once: true,
  });
  win.addEventListener("unload", () => onOverviewWindowUnload(win), {
    once: true,
  });

  Promise.resolve().then(() => {
    if (
      win.document.readyState === "complete" &&
      win.document.getElementById("zotero-figure-overview-root")
    ) {
      void onOverviewWindowLoad(win);
    }
  });
}
