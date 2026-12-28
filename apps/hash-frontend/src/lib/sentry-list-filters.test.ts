import { expect, test } from "vitest";

import {
  filterTelemetry,
  filterBreadcrumb,
  filterRecording,
} from "./sentry-list-filters";

import type { Event } from "@sentry/core";

const search = new URLSearchParams({
  type: "example",
  filter: JSON.stringify({ value: "private text" }),
});
search.append("filter", JSON.stringify({ value: "another value" }));
const privateUrl = `/entities?${search}#view`;
const publicUrl = "/types?sort=title";

test("excludes compressed replays that start, navigate or end on a filtered list", () => {
  const replay = { type: "replay_event", urls: [publicUrl] } as const;
  expect(filterTelemetry(replay, publicUrl)).toBe(replay);
  expect(filterTelemetry(replay, privateUrl)).toBeNull();
  const navigation = { ...replay, urls: [privateUrl, publicUrl] };
  expect(filterTelemetry(navigation, publicUrl)).toBeNull();
  const initial = {
    ...replay,
    urls: ["https://hash.ai/types?%66ilter=private"],
  };
  expect(filterTelemetry(initial)).toBeNull();
});

test("excludes navigation in both directions, including the previous URL after leaving a filtered page", () => {
  for (const [from, to] of [
    [privateUrl, publicUrl],
    [publicUrl, privateUrl],
  ]) {
    expect(
      filterRecording({
        data: { payload: { description: to, data: { previous: from } } },
      }),
    ).toBeNull();
    expect(
      filterBreadcrumb({ category: "navigation", data: { from, to } }),
    ).toBeNull();
  }
  const frame = { data: { payload: { description: publicUrl } } };
  expect(filterRecording(frame)).toBe(frame);
});

test.each([search.toString(), Object.fromEntries(search), Array.from(search)])(
  "removes filter queries and referring URLs from error and transaction requests (case %#)",
  (query) => {
    const event: Event = {
      request: {
        url: privateUrl,
        query_string: query,
        headers: { Referer: privateUrl, "User-Agent": "Browser" },
      },
    };
    expect(filterTelemetry(event)?.request).toEqual({
      url: "/entities",
      headers: { "User-Agent": "Browser" },
    });
  },
);

test("keeps unrelated URLs and filter-like names", () => {
  const event: Event = {
    request: {
      url: "/types?filterable=true",
      query_string: "filterable=true",
      headers: { Referer: publicUrl },
    },
  };
  const original = structuredClone(event);
  expect(filterTelemetry(event)).toEqual(original);
});
