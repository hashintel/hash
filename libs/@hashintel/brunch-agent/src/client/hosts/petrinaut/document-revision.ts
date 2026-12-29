import {
  hashPetrinautDocument,
  petrinautNonSemanticParts,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/**
 * Content hash of a net definition without layout, descriptions, appearance
 * or metadata. Changes to those parts leave the model's semantic view current.
 */
export type DocumentRevision = string;

export const documentRevisionOf = (definition: SDCPN): DocumentRevision =>
  hashPetrinautDocument(definition, { exclude: petrinautNonSemanticParts });

/**
 * Content hash of the whole net definition, so any change to it changes it:
 * a move, a description, a colour or metadata as much as a new node.
 */
export type WholeNetRevision = string;

export const wholeNetRevisionOf = (definition: SDCPN): WholeNetRevision =>
  hashPetrinautDocument(definition);
