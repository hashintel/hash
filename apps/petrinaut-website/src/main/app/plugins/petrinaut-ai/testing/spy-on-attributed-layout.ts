import { vi } from "vitest";

import type { Petrinaut, PetrinautCommands } from "@hashintel/petrinaut-core";

/**
 * A spy on `applyAutoLayout` in every view `instance.attributedTo` gives from
 * now on, as an assistant's edits use. It runs the view's own layout until a
 * test gives it an implementation.
 */
export const spyOnAttributedLayout = (instance: Petrinaut) => {
  let layoutOfView: PetrinautCommands["applyAutoLayout"] = (input) =>
    instance.commands.applyAutoLayout(input);
  const layout = vi.fn<PetrinautCommands["applyAutoLayout"]>((input) =>
    layoutOfView(input),
  );
  const attributedTo = instance.attributedTo;
  vi.spyOn(instance, "attributedTo").mockImplementation((attribution) => {
    const writers = attributedTo(attribution);
    layoutOfView = writers.commands.applyAutoLayout;
    return {
      ...writers,
      commands: { ...writers.commands, applyAutoLayout: layout },
    };
  });
  return layout;
};
