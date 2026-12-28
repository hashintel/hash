import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, vi } from "vitest";

const closed = () =>
  waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

/**
 * Presses the import button of the open dialog, lets the paced run go to its
 * end, and closes the dialog on its result.
 */
export const importFromDialog = async (button: string): Promise<void> => {
  // The design system's checkbox reports a tick a moment after the click.
  const control = await screen.findByRole("button", { name: button });
  // Only the run's own pauses are faked: the dialog opens and closes on real frames.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.click(control);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000);
  });
  vi.useRealTimers();
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
  await closed();
};

/** Answers the open dialog with "none", which closes it. */
export const leaveEveryNet = async (): Promise<void> => {
  fireEvent.click(
    await screen.findByRole("radio", { name: /^(None|Don’t import)/ }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Continue without importing" }),
  );
  await closed();
};
