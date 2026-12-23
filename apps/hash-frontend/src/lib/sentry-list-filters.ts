import type { Breadcrumb, Event, Integration } from "@sentry/core";

// Sentry applies this to SDK-collected URLs, but Replay maintains its own
// navigation log and embeds the current URL in compressed DOM snapshots.
export const urlQueryParams = { deny: ["filter"] };

const hasFilter = (value: unknown): boolean => {
  if (typeof value !== "string" || !value.includes("=")) {
    return false;
  }
  const start = value.indexOf("?");
  return new URLSearchParams(value.slice(start + 1).split("#", 1)[0]).has(
    "filter",
  );
};

export const filterBreadcrumb = (breadcrumb: Breadcrumb) => {
  const { from, to, url } = breadcrumb.data ?? {};
  return [from, to, url].some(hasFilter) ? null : breadcrumb;
};

export const filterRecording = <T extends { data: { payload: unknown } }>(
  frame: T,
) => {
  const { payload } = frame.data;
  if (payload && typeof payload === "object") {
    if ("description" in payload && hasFilter(payload.description)) {
      return null;
    }
    if (
      "data" in payload &&
      payload.data &&
      typeof payload.data === "object" &&
      Object.values(payload.data).some(hasFilter)
    ) {
      return null;
    }
  }
  return frame;
};

export const filterTelemetry = (event: Event, currentUrl?: string) => {
  // A replay event processor runs before Sentry sends the metadata and the
  // recording together. Skip affected segments because the custom frame hook
  // cannot change the snapshot URL inside the recording.
  if (
    event.type === "replay_event" &&
    (hasFilter(currentUrl) ||
      ("urls" in event &&
        Array.isArray(event.urls) &&
        event.urls.some(hasFilter)))
  ) {
    return null;
  }
  const request = event.request;
  if (request) {
    if (request.url && hasFilter(request.url)) {
      request.url = request.url.split("?", 1)[0];
    }
    const query = request.query_string;
    if (
      query &&
      (typeof query === "string"
        ? hasFilter(query)
        : Array.isArray(query)
          ? query.some(([key]) => key === "filter")
          : "filter" in query)
    ) {
      delete request.query_string;
    }
    for (const [key, value] of Object.entries(request.headers ?? {})) {
      if (request.headers && hasFilter(value)) {
        delete request.headers[key];
      }
    }
  }
  return event;
};

export const listFilterPrivacy: Integration = {
  name: "ListFilterPrivacy",
  processEvent: (event) =>
    filterTelemetry(
      event,
      typeof window === "undefined" ? undefined : window.location.href,
    ),
};
