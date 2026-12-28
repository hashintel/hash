// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import { trackPageView } from "./telemetry-client";

afterEach(() => vi.unstubAllGlobals());

it("omits logout destinations from both fields of a page view", () => {
  const send = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", send);
  const filters = new URLSearchParams({
    filter: JSON.stringify({ value: "private text" }),
  });
  const logout = `/?${new URLSearchParams({ return_to: `/entities?${filters}` })}`;
  trackPageView(logout);
  trackPageView(
    `/signin?mode=login&return_to=/me&%72eturn_to=${encodeURIComponent(logout)}#form`,
  );

  expect(
    send.mock.calls.map(([, options]) => JSON.parse(options.body).events[0]),
  ).toEqual([
    { type: "page", name: "/", properties: { path: "/" } },
    {
      type: "page",
      name: "/signin?mode=login#form",
      properties: { path: "/signin?mode=login#form" },
    },
  ]);
});

it("removes every filter from the page name and path on load and navigation", () => {
  const send = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", send);
  trackPageView("/entities?filter=private&view=graph&filter=second#list");
  trackPageView("/types?%66ilter=secret");
  const plain = "/types?slide=/@alice/types/entity-type/airport/v/1";
  trackPageView(plain);
  trackPageView("https://[?filter=private");
  const events = send.mock.calls.map(
    ([, options]) => JSON.parse(options.body).events[0],
  );
  expect(events).toEqual(
    ["/entities?view=graph#list", "/types", plain].map((path) => ({
      type: "page",
      name: path,
      properties: { path },
    })),
  );
});
