/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ReadOnlyReasonContext } from "../../../../../react/editing/use-read-only-reason";
import { DraftFieldInput } from "./draft-field-input";

afterEach(cleanup);

/**
 * A name field over "Belt", whose validator trims and refuses a blank. Its
 * note says the length of a draft, and nothing of a blank one.
 */
const renderName = () => {
  const onCommit = vi.fn();
  render(
    <ReadOnlyReasonContext value={null}>
      <DraftFieldInput
        label="Name"
        sourceId="belt"
        sourceValue="Belt"
        validate={(draft) =>
          draft.trim() === ""
            ? { valid: false, error: "Name cannot be empty" }
            : { valid: true, name: draft.trim() }
        }
        onCommit={onCommit}
        describeDraft={(draft) =>
          draft.trim() === "" ? null : `${draft.trim().length} characters`
        }
      />
    </ReadOnlyReasonContext>,
  );
  const input = screen.getByLabelText<HTMLInputElement>("Name");
  return {
    input,
    onCommit,
    leaveWith: (draft: string) => {
      fireEvent.change(input, { target: { value: draft } });
      fireEvent.blur(input);
    },
  };
};

describe("DraftFieldInput", () => {
  it("shows the source value, and commits the validated draft on blur", () => {
    const { input, onCommit, leaveWith } = renderName();
    expect(input.value).toBe("Belt");

    leaveWith(" Line ");

    expect(onCommit).toHaveBeenCalledExactlyOnceWith("Line");
  });

  it("commits nothing when the validated draft is the source value", () => {
    const { onCommit, leaveWith } = renderName();

    leaveWith("Belt ");

    expect(onCommit).not.toHaveBeenCalled();
  });

  it("shows the validator's error and commits nothing for a draft it refuses", () => {
    const { onCommit, leaveWith } = renderName();

    leaveWith("  ");

    expect(screen.getByText("Name cannot be empty")).not.toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("says what the draft would do while the input has focus", () => {
    const { input } = renderName();
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.focus(input);
    expect(screen.getByRole("status").textContent).toBe("4 characters");

    fireEvent.change(input, { target: { value: "Conveyor" } });
    expect(screen.getByRole("status").textContent).toBe("8 characters");

    fireEvent.blur(input);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows no note for a draft there is nothing to say about", () => {
    const { input } = renderName();

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "  " } });

    expect(screen.queryByRole("status")).toBeNull();
  });
});
