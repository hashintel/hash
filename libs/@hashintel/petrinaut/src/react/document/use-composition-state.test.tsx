/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { use, useEffect } from "react";
import { afterEach, expect, it } from "vitest";

import { SDCPNContext } from "./sdcpn-context";
import { useCompositionStateIndex } from "./use-composition-state";

import type {
  Component,
  CompositionStateIndex,
  Place,
  SDCPN,
} from "@hashintel/petrinaut-core";

afterEach(cleanup);

const place = (id: string): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  isPort: true,
  x: 0,
  y: 0,
});

const machine: Component = {
  id: "machine",
  name: "Machine",
  places: [place("in")],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const definition: SDCPN = {
  places: [place("buffer")],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  components: [machine],
  componentInstances: [
    {
      id: "cutter",
      name: "Cutter",
      component: { id: "machine" },
      parameterValues: {},
      x: 0,
      y: 0,
    },
  ],
};

const Reader = ({ read }: { read: (index: CompositionStateIndex) => void }) => {
  const index = useCompositionStateIndex();
  useEffect(() => read(index));
  return null;
};

const Harness = ({
  document,
  read,
}: {
  document: SDCPN;
  read: (index: CompositionStateIndex) => void;
}) => {
  const sdcpn = use(SDCPNContext);
  return (
    <SDCPNContext value={{ ...sdcpn, petriNetDefinition: document }}>
      <Reader read={read} />
    </SDCPNContext>
  );
};

/** The index read of one document after another, as edits make them. */
const readIndexes = (first: SDCPN, ...edited: SDCPN[]) => {
  const indexes: CompositionStateIndex[] = [];
  const read = (index: CompositionStateIndex) => {
    indexes.push(index);
  };
  const { rerender } = render(<Harness document={first} read={read} />);
  for (const document of edited) {
    rerender(<Harness document={document} read={read} />);
  }
  expect(indexes).toHaveLength(1 + edited.length);
  return indexes;
};

it("keeps the index through edits a composition does not depend on", () => {
  const visualizers = [{ id: "view", name: "View", code: "" }];
  const [first, ...later] = readIndexes(
    definition,
    { ...definition, visualizers },
    { ...definition, components: [{ ...machine, visualizers }] },
    { ...definition, scenarios: [], metrics: [] },
  );
  for (const index of later) {
    expect(index).toBe(first);
  }
});

it("reads the index again after an edit to the composition", () => {
  const [first, fused] = readIndexes(definition, {
    ...definition,
    fusions: [
      {
        id: "belt",
        members: [
          { kind: "place", placeId: "buffer" },
          {
            kind: "componentPort",
            componentInstanceId: "cutter",
            portPlaceId: "in",
          },
        ],
      },
    ],
  });
  expect(first?.flatPlaceId(["cutter"], "in")).toBe("cutter::in");
  expect(fused?.flatPlaceId(["cutter"], "in")).toBe("buffer");
});
