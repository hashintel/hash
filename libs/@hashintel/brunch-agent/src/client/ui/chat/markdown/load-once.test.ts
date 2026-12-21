import { expect, test, vi } from "vitest";

import { loadOnce } from "./load-once";

test("a failed load with no error tracker is logged once and turns the renderer off", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const failure = new Error("chunk failed to load");
  const renderer = loadOnce({
    load: () => Promise.reject(failure),
    renderer: "streamdown",
    failureMessage: "The Markdown renderer failed to load",
  });

  await expect(renderer.load(undefined)).resolves.toBeNull();
  await expect(renderer.load(undefined)).resolves.toBeNull();
  renderer.turnOff(new Error("later failure"), undefined);

  expect(renderer.current()).toBeNull();
  expect(consoleError).toHaveBeenCalledOnce();
  expect(consoleError).toHaveBeenCalledWith(
    "The Markdown renderer failed to load",
    failure,
  );

  consoleError.mockRestore();
});

test("a load shared with a caller that has no error tracker reports to the one that has", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const failure = new Error("chunk failed to load");
  const renderer = loadOnce({
    load: () => Promise.reject(failure),
    renderer: "highlighter",
    failureMessage: "Code highlighting failed to load",
  });

  await Promise.all([renderer.load({ capture }), renderer.load(undefined)]);
  renderer.turnOff(new Error("later failure"), { capture });

  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(failure, {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "highlighter" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
});

test("concurrent and later loads share one load of the renderer", async () => {
  const load = vi.fn(async () => "renderer");
  const renderer = loadOnce({
    load,
    renderer: "diagrams",
    failureMessage: "Diagrams failed to load",
  });

  expect(renderer.current()).toBeUndefined();
  await expect(
    Promise.all([renderer.load(undefined), renderer.load(undefined)]),
  ).resolves.toEqual(["renderer", "renderer"]);
  await expect(renderer.load(undefined)).resolves.toBe("renderer");

  expect(load).toHaveBeenCalledOnce();
  expect(renderer.current()).toBe("renderer");
});

test("a failed load is never tried again", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const load = vi.fn(async () => {
    throw new Error("chunk failed to load");
  });
  const renderer = loadOnce({
    load,
    renderer: "highlighter",
    failureMessage: "Code highlighting failed to load",
  });

  await Promise.all([renderer.load(undefined), renderer.load(undefined)]);
  await expect(renderer.load(undefined)).resolves.toBeNull();

  expect(load).toHaveBeenCalledOnce();
  consoleError.mockRestore();
});

test("a renderer turned off after it loaded stays off and does not load again", async () => {
  const capture = vi.fn();
  const load = vi.fn(async () => "renderer");
  const renderer = loadOnce({
    load,
    renderer: "diagrams",
    failureMessage: "Diagrams failed to load",
  });

  await renderer.load({ capture });
  const failure = new Error("a later part failed");
  renderer.turnOff(failure, { capture });
  await expect(renderer.load({ capture })).resolves.toBeNull();

  expect(load).toHaveBeenCalledOnce();
  expect(renderer.current()).toBeNull();
  expect(capture).toHaveBeenCalledExactlyOnceWith(failure, {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "diagrams" },
  });
});
