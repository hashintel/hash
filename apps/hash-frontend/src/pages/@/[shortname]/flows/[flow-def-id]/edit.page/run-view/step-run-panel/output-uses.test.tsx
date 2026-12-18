// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { OutputUses } from "./output-uses";
import { useStepPreview } from "./use-step-preview";

afterEach(cleanup);

it("keeps the most recent active preview across outputs, including when a reference disappears", () => {
  const highlight = vi.fn();
  const Panel = ({ ids }: { ids: string[] }) => {
    const preview = useStepPreview(highlight);
    return ids.map((stepId) => (
      <OutputUses
        key={stepId}
        onPreview={preview}
        onSelectStep={() => {}}
        valueUses={[
          {
            step: {
              kind: "action",
              stepId,
              actionDefinitionId: "answerQuestion",
              description: stepId,
              inputs: {},
            },
            properties: ["Question"],
          },
        ]}
      />
    ));
  };
  const { rerender } = render(<Panel ids={["First", "Second"]} />);
  const first = screen.getByRole("button", { name: "First" });
  const second = screen.getByRole("button", { name: "Second" });

  fireEvent.mouseEnter(first);
  fireEvent.focus(first);
  fireEvent.mouseLeave(first);
  expect(highlight).toHaveBeenLastCalledWith("First");
  fireEvent.mouseEnter(second);
  expect(highlight).toHaveBeenLastCalledWith("Second");
  fireEvent.mouseLeave(second);
  expect(highlight).toHaveBeenLastCalledWith("First");
  fireEvent.mouseEnter(second);
  fireEvent.blur(first);
  expect(highlight).toHaveBeenLastCalledWith("Second");
  fireEvent.focus(first);
  rerender(<Panel ids={["Second"]} />);
  expect(highlight).toHaveBeenLastCalledWith("Second");
  fireEvent.mouseLeave(second);
  expect(highlight).toHaveBeenLastCalledWith(null);
});
