import { config } from "../package.json";
import hooks from "./hooks";
import { openOverviewWindow } from "./modules/overview-window";

export interface AddonAPI {
  openOverview: (parentWindow?: Window) => void;
}

class Addon {
  public data: {
    alive: boolean;
    config: typeof config;
    env: "development" | "production";
    initialized?: boolean;
    locale?: {
      current: any;
    };
  };

  public hooks: typeof hooks;
  public api: AddonAPI;

  constructor() {
    this.data = {
      alive: true,
      config,
      env: __env__,
      initialized: false,
    };
    this.hooks = hooks;
    this.api = {
      openOverview: (parentWindow) => {
        openOverviewWindow(parentWindow);
      },
    };
  }
}

export default Addon;
