// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { TableColumnChips } from "./table-column-chips";

afterEach(cleanup);

test("keeps Title fixed and distinguishes moving a column from toggling it", () => {
  const onMove = vi.fn();
  const onToggle = vi.fn();
  render(
    <TableColumnChips
      columns={[
        { id: "title", title: "Title" },
        { id: "kind", title: "Type" },
        { id: "web", title: "Web" },
      ]}
      requiredId="title"
      hidden={[]}
      frozen={new Set(["title", "kind"])}
      onMove={onMove}
      onToggle={onToggle}
    />,
  );
  const type = screen.getByRole("button", { name: /Type/ });
  expect(screen.queryByRole("button", { name: /Title/ })).toBeNull();
  fireEvent.keyDown(type, { key: "ArrowLeft", altKey: true });
  expect(onMove).not.toHaveBeenCalled();
  fireEvent.keyDown(type, { key: "ArrowRight", altKey: true });
  expect(onMove).toHaveBeenCalledWith("kind", "web");
  expect(onToggle).not.toHaveBeenCalled();
  fireEvent.click(type);
  expect(onToggle).toHaveBeenCalledWith("kind");
  expect(onMove).toHaveBeenCalledTimes(1);
});
