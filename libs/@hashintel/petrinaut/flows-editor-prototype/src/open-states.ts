/**
 * Named states the pick checks open without clicking: `/flows?open=<name>` goes to the state's page and replays its
 * steps here in the app, then marks `<html data-open-state="<name>">` (or `failed: …`). The checker
 * (ops/projects/flows-editor/tools/pick-table/run-checks.cjs, `"open": "<name>"`) waits for that mark. Add a state here
 * instead of writing click steps into a check.
 *
 * A step waits up to 4 s for its element. `press` sends pointer down, up and click (DS menus open on pointer down);
 * `text` keeps only elements whose words include it; `hover` sends pointer enter and over.
 */
import { useEffect } from "react";

import { navigate, useLocation } from "./router";

type Step = { press?: string; hover?: string; text?: string; wait?: number };

export const openStates: Record<string, { path: string; steps: Step[] }> = {
  /** Send email's Recipient address "+" menu: values with their type (menu-at). */
  "send-email-recipient-menu": {
    path: "/flows/monthly-supplier-review?step=sendReviewEmail",
    steps: [{ press: '[aria-label="Add to Recipient address"]' }, { wait: 300 }],
  },
  /** A Find entities step added to a new flow and deleted again: the toast with Undo (toast-one-line). */
  "step-deleted-toast": {
    path: "/flows/new",
    steps: [
      { press: '[aria-label="Add a step after this one"]' },
      { press: '[role="menuitem"]', text: "Find entities" },
      { press: '[aria-label="Delete step"]' },
      { wait: 300 },
    ],
  },
};

const visible = (element: Element) => element.getClientRects().length > 0;

const find = async (selector: string, text?: string) => {
  for (let tries = 0; tries < 40; tries += 1) {
    const hit = [...globalThis.document.querySelectorAll(selector)].find(
      (element) => visible(element) && (!text || (element.textContent ?? "").includes(text)),
    );
    if (hit) {
      return hit;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
};

const fire = (element: Element, types: string[]) => {
  for (const type of types) {
    element.dispatchEvent(
      new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
      }),
    );
  }
};

const mark = (value: string) => {
  globalThis.document.documentElement.dataset.openState = value;
};

/** Read once: a navigation on the way to the state's page may drop the query. */
const wanted = new URLSearchParams(globalThis.location.search).get("open");
let navigated = false;
let replayed = false;

const replay = async (name: string, steps: Step[]) => {
  for (const [index, step] of steps.entries()) {
    if (step.wait) {
      await new Promise((resolve) => setTimeout(resolve, step.wait));
      continue;
    }
    const selector = step.press ?? step.hover ?? "";
    const element = await find(selector, step.text);
    if (!element) {
      mark(`failed: step ${index + 1} found no ${selector}${step.text ? ` with "${step.text}"` : ""}`);
      return;
    }
    fire(element, step.press ? ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] : ["pointerover", "pointerenter", "mouseover"]);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  mark(name);
};

/** `?open=<name>`: go to the state's page, then replay its steps once. `/flows/new` counts as reached on the new flow. */
export const useOpenState = () => {
  const { route, pathname } = useLocation();
  useEffect(() => {
    if (!wanted || replayed) {
      return;
    }
    const state = openStates[wanted];
    if (!state) {
      mark(`failed: no open state named ${wanted}`);
      return;
    }
    const target = state.path.split("?")[0] ?? "";
    const reached = target === "/flows/new" ? navigated && route.page === "editor" : pathname.endsWith(target);
    if (!reached) {
      if (!navigated) {
        navigated = true;
        navigate(state.path, { replace: true });
      }
      return;
    }
    replayed = true;
    // Not cleared on re-render: the replay must run once even if the page re-renders while it waits.
    setTimeout(() => {
      void replay(wanted, state.steps);
    }, 600);
  }, [route, pathname]);
};
