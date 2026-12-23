import { NextRequest, NextResponse } from "next/server";
import { expect, it, vi } from "vitest";

import { middleware } from "./middleware.page";
import { returnTypeAsJson } from "./middleware/return-types-as-json";

vi.mock(
  import("./middleware/return-types-as-json"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    returnTypeAsJson: vi.fn(() =>
      Promise.resolve(NextResponse.json({ kind: "propertyType" })),
    ),
  }),
);

const url = "https://hash.ai/@alice/types/property-type/airport-code/v/1";

it("serves the property type page to browsers and the schema to JSON clients", async () => {
  const page = await middleware(
    new NextRequest(url, {
      headers: { accept: "text/html,application/xhtml+xml" },
    }),
  );
  expect(page.headers.get("x-middleware-next")).toBe("1");
  expect(returnTypeAsJson).not.toHaveBeenCalled();
  const schema = await middleware(
    new NextRequest(url, { headers: { accept: "application/json" } }),
  );
  expect(returnTypeAsJson).toHaveBeenCalledOnce();
  expect(await schema.json()).toEqual({ kind: "propertyType" });
});
