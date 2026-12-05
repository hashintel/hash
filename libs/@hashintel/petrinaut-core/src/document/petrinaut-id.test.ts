import { describe, expect, it } from "vitest";

import {
  generatePetrinautId,
  isPetrinautId,
  toPetrinautId,
} from "./petrinaut-id";

describe("isPetrinautId", () => {
  it("accepts a lowercase UUID only", () => {
    expect(isPetrinautId("56c16f29-0b95-5de8-992d-54db5288e8c4")).toBe(true);
    expect(isPetrinautId("56C16F29-0B95-5DE8-992D-54DB5288E8C4")).toBe(false);
    expect(isPetrinautId("net-1")).toBe(false);
    expect(isPetrinautId(42)).toBe(false);
  });
});

describe("toPetrinautId", () => {
  it("lowercases a UUID", () => {
    expect(toPetrinautId("56C16F29-0B95-5DE8-992D-54DB5288E8C4")).toBe(
      "56c16f29-0b95-5de8-992d-54db5288e8c4",
    );
  });

  it("maps any other id to a fixed UUIDv5", () => {
    expect(toPetrinautId("net-1")).toBe("56c16f29-0b95-5de8-992d-54db5288e8c4");
    expect(toPetrinautId("component-1")).toBe(
      "5f244808-891b-52c8-b3ce-a179de9ebca1",
    );
  });

  it("is idempotent", () => {
    for (const id of ["net-1", "component__x", "", generatePetrinautId()]) {
      expect(toPetrinautId(toPetrinautId(id))).toBe(toPetrinautId(id));
      expect(isPetrinautId(toPetrinautId(id))).toBe(true);
    }
  });
});

describe("generatePetrinautId", () => {
  it("returns a fresh Petrinaut id on each call", () => {
    const first = generatePetrinautId();
    const second = generatePetrinautId();
    expect(isPetrinautId(first)).toBe(true);
    expect(first).not.toBe(second);
  });
});
