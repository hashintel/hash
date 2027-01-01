// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { actionStep, flowWith } from "./shared/step-fixtures";
import { useIsNewStep } from "./use-is-new-step";

afterEach(cleanup);

const renderWith = (flow = flowWith([])) => {
  const editor = createFlowEditor(flow);
  const { result, rerender } = renderHook<
    ReturnType<typeof useIsNewStep>,
    { openStepId: string | null }
  >(({ openStepId }) => useIsNewStep(editor, openStepId), {
    initialProps: { openStepId: null },
  });

  return {
    editor,
    tryRun: () => act(() => result.current.onRunTried()),
    isNewWhenOpen: (openStepId: string | null) => {
      rerender({ openStepId });
      return result.current.isNewStep;
    },
  };
};

it("counts a step added since the flow opened as new until its panel closes", () => {
  const { editor, isNewWhenOpen } = renderWith();
  let stepId = "";
  act(() => {
    stepId = editor.addStep("sendEmail", { position: { x: 0, y: 0 } });
  });

  expect(isNewWhenOpen(stepId)).toBe(true);
  expect(isNewWhenOpen(null)).toBe(false);
  expect(isNewWhenOpen(stepId)).toBe(false);
});

it("doesn't count a step the flow already had as new", () => {
  const { isNewWhenOpen } = renderWith(flowWith([actionStep("saved")]));

  expect(isNewWhenOpen("saved")).toBe(false);
});

it("stops counting an open step as new once the flow is tried", () => {
  const { editor, isNewWhenOpen, tryRun } = renderWith();
  let stepId = "";
  act(() => {
    stepId = editor.addStep("sendEmail", { position: { x: 0, y: 0 } });
  });
  expect(isNewWhenOpen(stepId)).toBe(true);

  tryRun();
  expect(isNewWhenOpen(stepId)).toBe(false);
});

it("doesn't count a step deleted before the flow was tried as new once it's back", () => {
  const { isNewWhenOpen, editor, tryRun } = renderWith(
    flowWith([actionStep("saved")]),
  );
  const removal = editor.removeStep("saved");
  tryRun();
  act(() => {
    editor.restoreStep(removal);
  });

  expect(isNewWhenOpen("saved")).toBe(false);
});
