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
