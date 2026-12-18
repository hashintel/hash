/**
 * A picture whose drawing code loads with the first canvas.
 *
 * A plugin is passed to the editor as the page starts, and its picture may
 * need code that is large, as a 3D library is. This picture stands in until
 * that code has arrived: it keeps the program, the size and the state it was
 * last given, then hands them over.
 */
import type {
  VisualizerPicture,
  VisualizerSurface,
  VisualizerUpdate,
} from "../../plugin-visualizer";

type Mount<Program> = (
  surface: VisualizerSurface,
) => VisualizerPicture<Program>;

export const lazyPicture = <Program>(
  surface: VisualizerSurface,
  loadMount: () => Promise<Mount<Program>>,
): VisualizerPicture<Program> => {
  let picture: VisualizerPicture<Program> | null = null;
  let disposed = false;
  let size = surface.size;
  let program: { readonly value: Program } | null = null;
  let update: VisualizerUpdate | null = null;

  const fail = (error: unknown) => {
    if (!disposed) {
      surface.notify([
        {
          message: `The picture could not start. ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ]);
    }
  };

  loadMount().then((mount) => {
    if (disposed) {
      return;
    }
    // The editor is no longer the caller here, so a throw is reported as
    // the picture reports what it cannot show.
    try {
      const started = mount({ ...surface, size });
      if (program) {
        started.load(program.value);
        if (update) {
          // The states in between were not drawn: nothing leads to this one.
          started.update({ ...update, settle: true });
        }
      }
      picture = started;
    } catch (error) {
      fail(error);
    }
  }, fail);

  return {
    load(next) {
      if (picture) {
        picture.load(next);
      } else {
        program = { value: next };
      }
    },
    update(next) {
      if (picture) {
        picture.update(next);
      } else {
        update = next;
      }
    },
    resize(next) {
      size = next;
      picture?.resize(next);
    },
    dispose() {
      disposed = true;
      picture?.dispose();
    },
  };
};
