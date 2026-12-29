/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { ExperimentsContext } from "../../../../../../react/experiments/context";
import { useEditorState } from "../../../../../../react/state/editor-context";
import { windowKey } from "../../../../../../react/state/open-windows";
import { WindowsEditor } from "../../../editor-view/editor-windows.test-helpers";
import { makeExperiment } from "./experiments-story-fixtures";
import { ExperimentsView } from "./experiments-view";

afterEach(cleanup);

const OpenWindowKeys = () => {
  const keys = useEditorState((editor) => editor.openWindows)
    .map(windowKey)
    .join(" ");

  return <output>{keys}</output>;
};

it("brings the window of the experiment picked in the list to the front", () => {
  const covered = makeExperiment(1, { id: "covered", name: "Covered" });
  const front = makeExperiment(2, { id: "front", name: "Front" });
  const setSelectedExperimentId = vi.fn();
  const View = () => (
    <ExperimentsContext
      value={{
        ...use(ExperimentsContext),
        experiments: [covered, front],
        setSelectedExperimentId,
      }}
    >
      <ExperimentsView />
    </ExperimentsContext>
  );
  render(
    <WindowsEditor
      initial={[
        { kind: "experiment", experimentId: covered.id },
        { kind: "experiment", experimentId: front.id },
      ]}
    >
      <OpenWindowKeys />
      <View />
    </WindowsEditor>,
  );

  fireEvent.click(screen.getByText("Covered"));

  expect(setSelectedExperimentId).toHaveBeenCalledWith("covered");
  expect(screen.getByRole("status").textContent).toBe(
    "experiment:front experiment:covered",
  );
});
