/** @vitest-environment jsdom */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { ZerothFileView } from "./zeroth-file-view";

afterEach(cleanup);

/** A quarter past two in the afternoon, local time. */
const at = new Date(2026, 11, 15, 14, 15, 9).getTime();

const file = {
  name: "net.py",
  text: "net = compose(move, queue)\n",
  issues: [],
};

test("shows nothing while no CLI writes a file", () => {
  const { container } = render(<ZerothFileView state={{ status: "none" }} />);

  expect(container.innerHTML).toBe("");
});

test("shows the file's text, and that it carries the whole net", () => {
  render(<ZerothFileView state={{ status: "ready", file, at }} />);

  const view = within(screen.getByRole("region", { name: "Zeroth file" }));
  expect(view.getByText("net.py")).toBeDefined();
  expect(view.getByRole("status").textContent).toBe(
    "The whole net is in the file. Updated at 14:15:09.",
  );
  expect(view.getByText("net = compose(move, queue)")).toBeDefined();
});

test("counts the parts of the net the file leaves out", () => {
  const issue = {
    subject: "Place Parts",
    message: "It holds coloured tokens.",
  };
  const { rerender } = render(
    <ZerothFileView
      state={{ status: "ready", file: { ...file, issues: [issue] }, at }}
    />,
  );
  expect(screen.getByRole("status").textContent).toBe(
    "1 part of the net is not in the file. Updated at 14:15:09.",
  );

  rerender(
    <ZerothFileView
      state={{ status: "ready", file: { ...file, issues: [issue, issue] }, at }}
    />,
  );
  expect(screen.getByRole("status").textContent).toBe(
    "2 parts of the net are not in the file. Updated at 14:15:09.",
  );
});

test("keeps the last file on screen while the next one is written", () => {
  render(<ZerothFileView state={{ status: "compiling", file }} />);

  expect(screen.getByRole("status").textContent).toBe("Updating.");
  expect(screen.getByText("net = compose(move, queue)")).toBeDefined();
});

test("a refusal replaces the file with its reason", () => {
  render(
    <ZerothFileView
      state={{ status: "failed", message: "The Zeroth CLI did not answer." }}
    />,
  );

  expect(screen.getByRole("status").textContent).toBe(
    "The Zeroth CLI did not answer.",
  );
  expect(screen.queryByText("net = compose(move, queue)")).toBeNull();
});
