// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { RunFlow } from "./run-flow";
import { actionStep, flowWith } from "./step-fixtures";

import type { WebId } from "@blockprotocol/type-system";

vi.mock("./use-run-blocker", () => ({
  useRunBlocker: () => "Fix the flow's problems first",
}));

afterEach(cleanup);

/** jsdom has no `PointerEvent`, whose `button` is a mouse event's. */
const press = (element: Element, button: number) =>
  fireEvent(element, new MouseEvent("pointerdown", { bubbles: true, button }));

it("says when Run is pressed while the flow can't be run, but not for a right-click", () => {
  const onBlockedPress = vi.fn();
  render(
    <RunFlow
      webId={"0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b" as WebId}
      editorState={createFlowEditor(flowWith([actionStep("email")])).getState()}
      saveRefusedReason={null}
      onBlockedPress={onBlockedPress}
      onRun={vi.fn()}
    />,
  );
  const run = screen.getByRole("button", { name: /Run$/ });

  press(run, 2);
  expect(onBlockedPress).not.toHaveBeenCalled();

  press(run, 0);
  expect(onBlockedPress).toHaveBeenCalledTimes(1);

  const focusable = run.closest("[tabindex='0']")!;
  fireEvent.keyDown(focusable, { key: "Tab" });
  expect(onBlockedPress).toHaveBeenCalledTimes(1);

  fireEvent.keyDown(focusable, { key: "Enter" });
  expect(onBlockedPress).toHaveBeenCalledTimes(2);
});
