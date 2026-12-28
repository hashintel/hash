// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { PersonFilterField } from "./person-filter-field";

import type { ComponentProps, ReactNode } from "react";

vi.mock("@hashintel/ds-components", () => ({
  Filter: ({
    value,
    errors,
    onChange,
  }: {
    value: { key: string; value: number };
    errors?: string[];
    onChange: (operator: string, value: number) => void;
  }) => (
    <>
      <input
        aria-label="Segment ID"
        defaultValue={value.value}
        onBlur={(event) =>
          onChange(value.key, Number(event.currentTarget.value))
        }
      />
      {errors?.[0]}
    </>
  ),
}));
vi.mock("./input-field", () => ({ InputField: () => null }));
vi.mock("./shared/condition-rows", () => ({
  ConditionRows: ({ rows }: { rows: { key: string; chip: ReactNode }[] }) =>
    rows.map(({ key, chip }) => <div key={key}>{chip}</div>),
}));

it("keeps both saved conditions when an edited segment ID is invalid", () => {
  const setInputSource = vi.fn();
  const segment = (segmentId: number) => ({
    kind: "segment",
    segmentId,
    operator: "inSegment",
  });
  const filter = { match: "all", conditions: [segment(1), segment(2)] };
  const props = {
    editor: { setInputSource },
    stepId: "find",
    input: { name: "filter" },
    problems: [],
    source: {
      kind: "constant",
      payload: { kind: "PersonFilter", value: filter },
    },
  };
  render(
    <PersonFilterField
      {...(props as unknown as ComponentProps<typeof PersonFilterField>)}
    />,
  );
  const [first] = screen.getAllByRole("textbox");
  fireEvent.blur(first!, { target: { value: "0" } });
  expect(
    screen.getByText("Enter a positive whole number for the segment ID."),
  ).toBeTruthy();
  expect(setInputSource).not.toHaveBeenCalled();
  fireEvent.blur(first!, { target: { value: "3" } });
  expect(setInputSource).toHaveBeenCalledWith("find", "filter", {
    kind: "constant",
    payload: {
      kind: "PersonFilter",
      value: { ...filter, conditions: [segment(3), segment(2)] },
    },
  });
});
