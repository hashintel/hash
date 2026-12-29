import { describe, expect, it, vi } from "vitest";

import { isPetrinautId, toPetrinautId } from "../../document/petrinaut-id";
import { editNet } from "../../patches";
import { createJsonDocHandle } from "./create-json-doc-handle";

import type { SDCPN } from "../../types/sdcpn";
import type { DocChangeEvent, NetChange, PetrinautDocHandle } from "../types";

const empty = (): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

const addPlace = (handle: PetrinautDocHandle, name: string): NetChange =>
  handle.apply(
    editNet(handle.doc(), (net) => {
      net.places.push({
        id: toPetrinautId(name),
        name,
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    }),
  )!;

const placesOf = (net: SDCPN | undefined): string[] | undefined =>
  net?.places.map(({ name }) => name);

describe("createJsonDocHandle", () => {
  it("defaults to a random Petrinaut id", () => {
    expect(isPetrinautId(createJsonDocHandle({ initial: empty() }).id)).toBe(
      true,
    );
  });

  it("converts a non-UUID id with toPetrinautId", () => {
    expect(createJsonDocHandle({ id: "net-1", initial: empty() }).id).toBe(
      toPetrinautId("net-1"),
    );
  });

  it.each([undefined, null, 0, 3])(
    "preserves capacity %s through canonical initialization and JSON reopening",
    (capacity) => {
      const initial: SDCPN = {
        ...empty(),
        places: [
          {
            id: toPetrinautId("p1"),
            name: "Capacity",
            colorId: null,
            dynamicsEnabled: false,
            x: 1,
            y: 2,
            ...(capacity === undefined ? {} : { capacity }),
          },
        ],
      };
      const handle = createJsonDocHandle({ initial });
      expect(handle.doc()).toStrictEqual(initial);
      // This is the serialization of our controlled canonical fixture, not external input.
      const serialized = JSON.parse(JSON.stringify(handle.doc())) as SDCPN;
      const reopened = createJsonDocHandle({ initial: serialized });
      expect(reopened.doc()).toStrictEqual(initial);
    },
  );

  it("keeps the data of an extension that is off", () => {
    const types: SDCPN["types"] = [
      {
        id: toPetrinautId("t1"),
        name: "Colour",
        iconSlug: "circle",
        displayColor: "#FF0000",
        elements: [],
      },
    ];
    const handle = createJsonDocHandle({
      initial: { ...empty(), types },
      capabilities: { disabledExtensions: ["colors"] },
    });

    expect(handle.doc().types).toEqual(types);
  });

  it("reports a change with its id, its patches and the net it made", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const events: DocChangeEvent[] = [];
    handle.subscribe((event) => events.push(event));

    const change = addPlace(handle, "A");

    expect(events).toEqual([
      {
        source: "local",
        changes: [change],
        patches: [
          {
            op: "add",
            path: ["places", toPetrinautId("A")],
            value: handle.doc().places[0],
            index: 0,
          },
        ],
        next: handle.doc(),
      },
    ]);
    expect(handle.version()).toEqual([change.id]);
  });

  it("makes no change out of no patch", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const listener = vi.fn();
    handle.subscribe(listener);
    const version = handle.version();

    expect(handle.apply([])).toBeNull();
    expect(handle.version()).toEqual(version);
    expect(listener).not.toHaveBeenCalled();
  });

  it("makes no change when it is read-only", () => {
    const handle = createJsonDocHandle({
      initial: empty(),
      capabilities: { readonly: true },
    });
    const listener = vi.fn();
    handle.subscribe(listener);

    expect(addPlace(handle, "A")).toBeNull();
    expect(handle.doc()).toEqual(empty());
    expect(listener).not.toHaveBeenCalled();
  });

  it("gives another net after a change, and leaves the former one as it was", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const before = handle.doc();
    addPlace(handle, "A");

    expect(handle.doc()).not.toBe(before);
    expect(before).toEqual(empty());
  });

  it("gives back the net at each version it keeps", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const first = handle.version();
    const change = addPlace(handle, "A");
    addPlace(handle, "B");

    expect(handle.log?.changes.get()).toHaveLength(3);
    expect(placesOf(handle.log?.at(first))).toEqual([]);
    expect(placesOf(handle.log?.at([change.id]))).toEqual(["A"]);
    expect(handle.log?.at(["another"])).toBeUndefined();
  });

  it("keeps the last changes up to the limit, and the net they start from", () => {
    const handle = createJsonDocHandle({ initial: empty(), historyLimit: 2 });
    const [a, b, c, d] = ["A", "B", "C", "D"].map((name) =>
      addPlace(handle, name),
    );

    expect(handle.log?.changes.get()).toEqual([b, c, d]);
    expect(handle.log?.at([a!.id])).toBeUndefined();
    expect(placesOf(handle.log?.at([b!.id]))).toEqual(["A", "B"]);
  });

  it("has no log with a limit of 0", () => {
    const handle = createJsonDocHandle({ initial: empty(), historyLimit: 0 });
    addPlace(handle, "A");

    expect(handle.log).toBeUndefined();
    expect(placesOf(handle.doc())).toEqual(["A"]);
  });
});
