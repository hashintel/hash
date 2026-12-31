import { afterEach, describe, expect, it, vi } from "vitest";

import { keepSlideInHash } from "./slide-hash";

const pageWith = (hash: string, replaceState: History["replaceState"]) => {
  vi.stubGlobal("window", {
    location: { hash },
    history: { state: null, replaceState },
  });
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("keepSlideInHash", () => {
  it("names the slide in the address, once", () => {
    const replaceState = vi.fn<History["replaceState"]>();
    pageWith("#title", replaceState);
    keepSlideInHash("title");
    expect(replaceState).not.toHaveBeenCalled();
    keepSlideInHash("net");
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "#net");
  });

  it("goes on where the page may not change its address", () => {
    pageWith("", () => {
      throw new DOMException("about:srcdoc", "SecurityError");
    });
    expect(() => keepSlideInHash("net")).not.toThrow();
  });
});
