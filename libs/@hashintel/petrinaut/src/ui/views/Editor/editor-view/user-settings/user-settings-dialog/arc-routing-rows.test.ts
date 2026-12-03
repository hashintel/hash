import { describe, expect, it } from "vitest";

import { defaultArcRoutingSettings } from "@hashintel/petrinaut-core";

import { arcRoutingRows } from "./arc-routing-rows";

describe("the arc routing rows", () => {
  it("list every routing value once", () => {
    expect(arcRoutingRows.map(({ key }) => key).toSorted()).toEqual(
      Object.keys(defaultArcRoutingSettings).toSorted(),
    );
  });

  it("write each default as a short text", () => {
    expect(
      arcRoutingRows.map(({ key, format }) =>
        format(defaultArcRoutingSettings[key]),
      ),
    ).toEqual(["16 px", "50%", "50%", "50%", "40°", "1.5×"]);
  });
});
