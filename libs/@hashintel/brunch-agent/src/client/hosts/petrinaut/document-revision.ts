import {
  hashPetrinautDocument,
  petrinautNonSemanticParts,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/**
 * Content hash of a net definition without layout, descriptions, appearance
 * or metadata. Changes to those parts leave the model's semantic view current.
 * The visualizers of a net are elements a view lists, so adding, renaming or
 * removing one moves the revision. Their code is appearance, as the code of a
 * place's visualizer is.
 */
export type DocumentRevision = string;

const partsLeftOut = petrinautNonSemanticParts.filter(
  (part) => part !== "visualizers",
);

/** `net` with its visualizers listed and none of their code. */
const withoutVisualizerCode = <Net extends Pick<SDCPN, "visualizers">>(
  net: Net,
): Net =>
  net.visualizers === undefined
    ? net
    : {
        ...net,
        visualizers: net.visualizers.map((visualizer) => ({
          ...visualizer,
          code: "",
        })),
      };

export const documentRevisionOf = (definition: SDCPN): DocumentRevision =>
  hashPetrinautDocument(
    {
      ...withoutVisualizerCode(definition),
      ...(definition.components && {
        components: definition.components.map(withoutVisualizerCode),
      }),
    },
    { exclude: partsLeftOut },
  );

/**
 * Content hash of the whole net definition, so any change to it changes it:
 * a move, a description, a colour or metadata as much as a new node.
 */
export type WholeNetRevision = string;

export const wholeNetRevisionOf = (definition: SDCPN): WholeNetRevision =>
  hashPetrinautDocument(definition);
