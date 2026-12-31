/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import {
  createObjectViewRegistry,
  type ObjectViewRegistry,
} from "./object-view-registry";
import { ObjectViewsContext, useObjectView } from "./use-object-view";

afterEach(cleanup);

const Badge = ({ id, label }: { id: string | null; label: string }) => (
  <span ref={useObjectView(id === null ? null : { type: "place", id })}>
    {label}
  </span>
);

const renderBadge = () => {
  const remove = vi.fn();
  const register = vi.fn<ObjectViewRegistry["register"]>(() => remove);
  const registry: ObjectViewRegistry = {
    ...createObjectViewRegistry(),
    register,
  };
  const badge = (id: string | null, label: string) => (
    <ObjectViewsContext value={registry}>
      <Badge id={id} label={label} />
    </ObjectViewsContext>
  );
  const view = render(badge("place-1", "1 token"));

  return {
    register,
    remove,
    rerender: (id: string | null, label: string) =>
      view.rerender(badge(id, label)),
  };
};

it("registers the element once, however often its view renders", () => {
  const { register, remove, rerender } = renderBadge();

  rerender("place-1", "2 tokens");
  rerender("place-1", "3 tokens");

  expect(register).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();
});

it("registers the element again when the view shows another object", () => {
  const { register, remove, rerender } = renderBadge();

  rerender("place-2", "1 token");

  expect(remove).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenLastCalledWith(
    { type: "place", id: "place-2" },
    expect.any(HTMLSpanElement),
  );
});

it("registers nothing for a view that shows no object", () => {
  const { register, remove, rerender } = renderBadge();

  rerender(null, "1 token");

  expect(remove).toHaveBeenCalledTimes(1);
  expect(register).toHaveBeenCalledTimes(1);
});
