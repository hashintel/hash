/** @vitest-environment jsdom */
import { renderHook } from "@testing-library/react";
import { use, type ReactNode } from "react";
import { expect, it } from "vitest";

import { SDCPNContext } from "../../../../react/document/sdcpn-context";
import { emptySdcpn } from "../../../../react/editing/editor-test-harness";
import {
  useEntityNameProblems,
  useHasEntityNameProblems,
} from "./use-entity-name-problems";

import type { SDCPN } from "@hashintel/petrinaut-core";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const over =
  (petriNetDefinition: SDCPN) =>
  ({ children }: { children: ReactNode }) => (
    <SDCPNContext value={{ ...use(SDCPNContext), petriNetDefinition }}>
      {children}
    </SDCPNContext>
  );

it("finds no problem in a document whose names stand", () => {
  const wrapper = over({ ...emptySdcpn, places: [place("a", "Queue")] });

  expect(renderHook(useEntityNameProblems, { wrapper }).result.current).toEqual(
    [],
  );
  expect(renderHook(useHasEntityNameProblems, { wrapper }).result.current).toBe(
    false,
  );
});

it("finds each entity whose name cannot stand", () => {
  const wrapper = over({
    ...emptySdcpn,
    places: [place("a", "Queue"), place("b", "Queue"), place("c", "in line")],
  });

  expect(
    renderHook(useEntityNameProblems, { wrapper }).result.current.map(
      ({ id, reason }) => [id, reason],
    ),
  ).toEqual([
    ["a", "duplicate"],
    ["b", "duplicate"],
    ["c", "invalid"],
  ]);
  expect(renderHook(useHasEntityNameProblems, { wrapper }).result.current).toBe(
    true,
  );
});
