import {
  type EntityNameChanges,
  parseSDCPNDocument,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { layOutNet } from "./lay-out-net";
import { pickFile } from "./pick-file";

/** What reading a net file gives: the net to open, or why the file was refused. */
export type ImportedNet =
  | {
      readonly ok: true;
      readonly net: {
        readonly title: string;
        readonly petriNetDefinition: SDCPN;
      };
      /** The file gave no positions, so the net comes laid out and its view wants fitting. */
      readonly laidOut: boolean;
      /**
       * The names reading the file changed to fit the rule of their kind, and
       * the code that could not follow. Null where every name of the file stood.
       */
      readonly nameChanges: EntityNameChanges | null;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Has the user pick a net file, YAML or JSON, and reads it. Resolves `null`
 * when the picker is cancelled.
 */
export const importNet = async (): Promise<ImportedNet | null> => {
  const file = await pickFile(".yaml,.yml,.json");
  if (!file) {
    return null;
  }
  const content = await file.text().catch(() => null);
  if (content === null) {
    return { ok: false, error: "Failed to read file" };
  }
  const result = parseSDCPNDocument(content);
  if (!result.ok) {
    return result;
  }

  const { sdcpn, hadMissingPositions, nameChanges } = result;

  return {
    ok: true,
    laidOut: hadMissingPositions,
    nameChanges,
    net: {
      title: sdcpn.title,
      // Laid out before the net opens, so it opens once, in place.
      petriNetDefinition: hadMissingPositions ? await layOutNet(sdcpn) : sdcpn,
    },
  };
};
