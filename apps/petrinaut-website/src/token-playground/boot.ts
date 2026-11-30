/**
 * Reads the token playground's URL flag and shared recipe before the router
 * runs, because the router's redirects drop search params and hashes it does
 * not know. Both are kept for the tab's lifetime in session storage.
 *
 *   ?tune=1          shows the panel
 *   ?tune=0          hides it again
 *   #tune=<recipe>   opens a shared recipe
 */

const enabledKey = "token-playground:enabled";
const autoRunKey = "token-playground:auto-run";

/** `?tune=run` also starts a simulation and opens its timeline. */
const runFlag = "run";
const sharedRecipeKey = "token-playground:shared-recipe";

export const tuneSearchParam = "tune";
export const tuneHashPrefix = "#tune=";

const readStartingUrl = (): void => {
  try {
    const flag = new URLSearchParams(window.location.search).get(
      tuneSearchParam,
    );
    if (flag === "0") {
      window.sessionStorage.setItem(enabledKey, "0");
    } else if (flag !== null) {
      window.sessionStorage.setItem(enabledKey, "1");
      if (flag === runFlag) {
        window.sessionStorage.setItem(autoRunKey, "1");
      } else {
        window.sessionStorage.removeItem(autoRunKey);
      }
    }

    if (window.location.hash.startsWith(tuneHashPrefix)) {
      window.sessionStorage.setItem(enabledKey, "1");
      window.sessionStorage.setItem(
        sharedRecipeKey,
        window.location.hash.slice(tuneHashPrefix.length),
      );
    }
  } catch {
    // Storage is unavailable: the panel stays hidden.
  }
};

readStartingUrl();

// Asks the editor to start with its node list closed, so the token types,
// which carry color, are in view.
try {
  if (window.sessionStorage.getItem(enabledKey) !== "0") {
    document.documentElement.dataset.petrinautEntities = "types-first";
  }
} catch {
  // Storage is unavailable: the editor keeps its usual start.
}

/**
 * Whether the playground's corner button is shown at all. It is on every page
 * of this prototype unless the tab was opened with `?tune=0`.
 */
export const isTokenPlaygroundAvailable = (): boolean => {
  try {
    return window.sessionStorage.getItem(enabledKey) !== "0";
  } catch {
    return false;
  }
};

/** Whether the tab asked for the playground, so its panel starts open. */
export const isTokenPlaygroundEnabled = (): boolean => {
  try {
    return window.sessionStorage.getItem(enabledKey) === "1";
  } catch {
    return false;
  }
};

/** The recipe the tab was opened with, returned once. */
export const takeSharedRecipe = (): string | null => {
  try {
    const encoded = window.sessionStorage.getItem(sharedRecipeKey);
    window.sessionStorage.removeItem(sharedRecipeKey);
    return encoded;
  } catch {
    return null;
  }
};

/** Whether the tab asked for a simulation to be started, returned once. */
export const takeAutoRun = (): boolean => {
  try {
    const asked = window.sessionStorage.getItem(autoRunKey) === "1";
    window.sessionStorage.removeItem(autoRunKey);
    return asked;
  } catch {
    return false;
  }
};
