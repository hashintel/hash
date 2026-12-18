import { describe, expect, it, vi } from "vitest";

import { lazyPicture } from "./lazy-picture";

import type {
  VisualizerPicture,
  VisualizerSurface,
  VisualizerUpdate,
} from "../../plugin-visualizer";

const updateOf = (settle: boolean): VisualizerUpdate => ({
  cause: "playback",
  settle,
  event: { index: 1, time: 2, transitions: ["Load"] },
  time: 2,
  speed: 1,
  places: {},
  parameters: {},
});

type Mount = (surface: VisualizerSurface) => VisualizerPicture<string>;

/** A surface, and a drawing module that arrives when the test says so. */
const setup = () => {
  const notify = vi.fn<VisualizerSurface["notify"]>();
  const surface: VisualizerSurface = {
    canvas: {} as HTMLCanvasElement,
    size: { width: 400, height: 300, pixelRatio: 1 },
    notify,
  };
  const calls: string[] = [];
  const mounted: VisualizerSurface[] = [];
  const mount: Mount = (given) => {
    mounted.push(given);
    return {
      load: (program) => calls.push(`load ${program}`),
      update: ({ settle }) => calls.push(settle ? "update at once" : "update"),
      resize: ({ width }) => calls.push(`resize ${width}`),
      dispose: () => calls.push("dispose"),
    };
  };
  let resolve: (arrived: Mount) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const arriving = new Promise<Mount>((onArrived, onFailed) => {
    resolve = onArrived;
    reject = onFailed;
  });
  const picture = lazyPicture(surface, () => arriving);
  return { picture, calls, mounted, mount, notify, resolve, reject };
};

/** Lets the callbacks of a settled promise run. */
const settled = () => new Promise<void>((done) => setTimeout(done));

describe("a picture whose drawing code loads with the first canvas", () => {
  it("hands over the program, the size and the last state once the code has arrived", async () => {
    const { picture, calls, mounted, mount, resolve } = setup();

    picture.load("first");
    picture.update(updateOf(true));
    picture.load("second");
    picture.update(updateOf(false));
    picture.resize({ width: 800, height: 600, pixelRatio: 2 });
    expect(calls).toEqual([]);

    resolve(mount);
    await settled();

    // The states in between were not drawn, so nothing leads to the last one.
    expect(calls).toEqual(["load second", "update at once"]);
    expect(mounted[0]?.size).toEqual({
      width: 800,
      height: 600,
      pixelRatio: 2,
    });
  });

  it("passes every call straight on after that", async () => {
    const { picture, calls, mount, resolve } = setup();
    resolve(mount);
    await settled();

    picture.load("first");
    picture.update(updateOf(false));
    picture.resize({ width: 800, height: 600, pixelRatio: 2 });
    picture.dispose();

    expect(calls).toEqual(["load first", "update", "resize 800", "dispose"]);
  });

  it("starts nothing on a canvas that was let go before the code arrived", async () => {
    const { picture, mounted, mount, resolve } = setup();

    picture.load("first");
    picture.dispose();
    resolve(mount);
    await settled();

    expect(mounted).toEqual([]);
  });

  it("says so when the code does not arrive, or does not start", async () => {
    const offline = setup();
    offline.reject(new Error("Failed to fetch"));
    await settled();
    expect(offline.notify).toHaveBeenCalledWith([
      { message: "The picture could not start. Failed to fetch" },
    ]);

    const broken = setup();
    broken.picture.load("first");
    broken.resolve(() => {
      throw new Error("A 3D scene needs WebGL.");
    });
    await settled();
    expect(broken.notify).toHaveBeenCalledWith([
      { message: "The picture could not start. A 3D scene needs WebGL." },
    ]);
  });
});
