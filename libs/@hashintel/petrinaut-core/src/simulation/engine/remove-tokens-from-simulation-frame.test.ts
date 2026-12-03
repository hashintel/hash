import { describe, expect, it } from "vitest";

import { materializeEngineFrame } from "../frames/internal-frame";
import {
  decodePlaceTokens,
  makeTestFrame,
  realElements,
  type TestFrame,
} from "../frames/internal-frame.test-helpers";
import { removeTokensFromSimulationFrame as removeTokensFromEngineFrame } from "./remove-tokens-from-simulation-frame";

import type { TokenRecord } from "../../types/sdcpn";
import type { EngineFrameSnapshot } from "../frames/internal-frame";
import type { EngineFrame } from "./types";

function removeTokensFromSimulationFrame(
  frame: TestFrame,
  tokensToRemove: Map<string, Set<number> | number>,
): {
  frame: EngineFrame;
  snapshot: EngineFrameSnapshot;
  decode: (placeId: string) => TokenRecord[];
} {
  const result = removeTokensFromEngineFrame(
    frame,
    tokensToRemove,
    frame.layout,
  );
  return {
    frame: result,
    snapshot: materializeEngineFrame(frame.layout, result),
    decode: (placeId) => decodePlaceTokens(frame.layout, result, placeId),
  };
}

describe("removeTokensFromSimulationFrame", () => {
  it("throws error when place ID is not found", () => {
    const frame = makeTestFrame({ places: {} });

    expect(() => {
      removeTokensFromSimulationFrame(
        frame,
        new Map([["nonexistent", new Set([0])]]),
      );
    }).toThrow("Place with ID nonexistent not found");
  });

  it("returns frame unchanged when tokens map is empty", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0", "d1"),
          tokens: [
            { d0: 1, d1: 2 },
            { d0: 3, d1: 4 },
            { d0: 5, d1: 6 },
          ],
        },
      },
    });

    const result = removeTokensFromEngineFrame(frame, new Map(), frame.layout);

    expect(result).toBe(frame);
  });

  it("throws error when token index is out of bounds", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }],
        },
      },
    });

    expect(() => {
      removeTokensFromSimulationFrame(
        frame,
        new Map([["Place1", new Set([3])]]),
      );
    }).toThrow("Invalid token index 3 for place Place1. Place has 2 tokens.");
  });

  it("returns frame unchanged when place has empty set of indices", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }, { d0: 3 }],
        },
      },
    });

    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place1", new Set<number>()]]),
    );

    expect(result.decode("Place1")).toEqual([{ d0: 1 }, { d0: 2 }, { d0: 3 }]);
    expect(result.snapshot.places.Place1?.count).toBe(3);
  });

  it("removes a single token from a place with one attribute", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }, { d0: 3 }],
        },
      },
    });

    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place1", new Set([1])]]),
    );

    expect(result.decode("Place1")).toEqual([{ d0: 1 }, { d0: 3 }]);
    expect(result.snapshot.places.Place1?.count).toBe(2);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
  });

  it("removes multiple tokens from a place with one attribute", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }, { d0: 3 }, { d0: 4 }],
        },
      },
    });

    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place1", new Set([0, 2])]]),
    );

    expect(result.decode("Place1")).toEqual([{ d0: 2 }, { d0: 4 }]);
    expect(result.snapshot.places.Place1?.count).toBe(2);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
  });

  it("removes tokens from a place with multi-attribute tokens", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0", "d1", "d2"),
          tokens: [
            { d0: 1, d1: 2, d2: 3 },
            { d0: 4, d1: 5, d2: 6 },
            { d0: 7, d1: 8, d2: 9 },
          ],
        },
      },
    });

    // Remove token at index 1 (middle token: {4,5,6})
    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place1", new Set([1])]]),
    );

    expect(result.decode("Place1")).toEqual([
      { d0: 1, d1: 2, d2: 3 },
      { d0: 7, d1: 8, d2: 9 },
    ]);
    expect(result.snapshot.places.Place1?.count).toBe(2);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
  });

  it("adjusts byte offsets for subsequent places after removal", () => {
    const frame = makeTestFrame({
      places: {
        // 2 tokens with stride 16 bytes → Place2 starts at byte offset 32
        Place1: {
          elements: realElements("d0", "d1"),
          tokens: [
            { d0: 1, d1: 2 },
            { d0: 3, d1: 4 },
          ],
        },
        Place2: {
          elements: realElements("d0"),
          tokens: [{ d0: 5 }, { d0: 6 }, { d0: 7 }],
        },
      },
    });

    // Remove one token from Place1
    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place1", new Set([0])]]),
    );

    // Expected: Place1: [{3,4}]  |  Place2: [{5}], [{6}], [{7}]
    expect(result.decode("Place1")).toEqual([{ d0: 3, d1: 4 }]);
    expect(result.decode("Place2")).toEqual([{ d0: 5 }, { d0: 6 }, { d0: 7 }]);
    expect(result.snapshot.places.Place1?.count).toBe(1);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
    // Place2's byte offset should be adjusted from 32 to 16 (removed one
    // 16-byte token)
    expect(result.snapshot.places.Place2?.byteOffset).toBe(16);
    expect(result.snapshot.places.Place2?.count).toBe(3);
  });

  it("removes all tokens from a place", () => {
    const frame = makeTestFrame({
      places: {
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }],
        },
        Place2: {
          elements: realElements("d0"),
          tokens: [{ d0: 3 }, { d0: 4 }],
        },
      },
    });

    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place1", new Set([0, 1])]]),
    );

    expect(result.decode("Place1")).toEqual([]);
    expect(result.decode("Place2")).toEqual([{ d0: 3 }, { d0: 4 }]);
    expect(result.snapshot.places.Place1?.count).toBe(0);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
    expect(result.snapshot.places.Place2?.byteOffset).toBe(0);
    expect(result.snapshot.places.Place2?.count).toBe(2);
  });

  it("handles removal from middle place with three places", () => {
    const frame = makeTestFrame({
      places: {
        // Stride 8 bytes each: Place1 @ 0, Place2 @ 16, Place3 @ 40
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }],
        },
        Place2: {
          elements: realElements("d0"),
          tokens: [{ d0: 3 }, { d0: 4 }, { d0: 5 }],
        },
        Place3: {
          elements: realElements("d0"),
          tokens: [{ d0: 6 }, { d0: 7 }],
        },
      },
    });

    // Remove one token from Place2 (middle place)
    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([["Place2", new Set([1])]]),
    );

    // Expected: Place1: [{1}, {2}] | Place2: [{3}, {5}] | Place3: [{6}, {7}]
    expect(result.decode("Place1")).toEqual([{ d0: 1 }, { d0: 2 }]);
    expect(result.decode("Place2")).toEqual([{ d0: 3 }, { d0: 5 }]);
    expect(result.decode("Place3")).toEqual([{ d0: 6 }, { d0: 7 }]);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
    expect(result.snapshot.places.Place1?.count).toBe(2);
    expect(result.snapshot.places.Place2?.byteOffset).toBe(16);
    expect(result.snapshot.places.Place2?.count).toBe(2);
    // Place3's byte offset should be adjusted from 40 to 32 (removed one
    // 8-byte token)
    expect(result.snapshot.places.Place3?.byteOffset).toBe(32);
    expect(result.snapshot.places.Place3?.count).toBe(2);
  });

  it("removes tokens from multiple places simultaneously", () => {
    const frame = makeTestFrame({
      places: {
        // Place1 @ 0 (stride 8), Place2 @ 24 (stride 16), Place3 @ 56 (stride 8)
        Place1: {
          elements: realElements("d0"),
          tokens: [{ d0: 1 }, { d0: 2 }, { d0: 3 }],
        },
        Place2: {
          elements: realElements("d0", "d1"),
          tokens: [
            { d0: 4, d1: 5 },
            { d0: 6, d1: 7 },
          ],
        },
        Place3: {
          elements: realElements("d0"),
          tokens: [{ d0: 8 }, { d0: 9 }],
        },
      },
    });

    // Remove tokens from multiple places: token 1 from Place1, token 0 from Place2,
    // token 1 from Place3
    const result = removeTokensFromSimulationFrame(
      frame,
      new Map([
        ["Place1", new Set([1])],
        ["Place2", new Set([0])],
        ["Place3", new Set([1])],
      ]),
    );

    // Expected: Place1: [{1}, {3}] | Place2: [{6,7}] | Place3: [{8}]
    expect(result.decode("Place1")).toEqual([{ d0: 1 }, { d0: 3 }]);
    expect(result.decode("Place2")).toEqual([{ d0: 6, d1: 7 }]);
    expect(result.decode("Place3")).toEqual([{ d0: 8 }]);
    expect(result.snapshot.places.Place1?.count).toBe(2);
    expect(result.snapshot.places.Place1?.byteOffset).toBe(0);
    expect(result.snapshot.places.Place2?.count).toBe(1);
    expect(result.snapshot.places.Place2?.byteOffset).toBe(16);
    expect(result.snapshot.places.Place3?.count).toBe(1);
    expect(result.snapshot.places.Place3?.byteOffset).toBe(32);
  });
});
