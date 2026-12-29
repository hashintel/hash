import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * The version of the layout below. It counts changes to where things sit in a
 * net's document, and is not the version of the net's file format.
 */
export const netDocumentLayoutVersion = 1;

/**
 * A net as its Automerge document holds it: the net under a key of its own,
 * beside its title, so that more can be kept with a net without moving it.
 *
 * `@patchwork`, `title` and `petriNetDefinition` are the keys a Patchwork
 * document of this type has, so a tool that reads them can tell what the
 * document is.
 */
export type NetDocument = {
  "@patchwork": { type: "petrinaut-petrinet" };
  /** The layout version of the build that started the document. */
  layoutVersion: number;
  title: string;
  /** The net as Core writes one, its collections as lists. */
  petriNetDefinition: SDCPN;
};

/** The document a net starts as. It shares nothing with `definition`. */
export const netDocumentOf = (net: {
  title: string;
  definition: SDCPN;
}): NetDocument => ({
  "@patchwork": { type: "petrinaut-petrinet" },
  layoutVersion: netDocumentLayoutVersion,
  title: net.title,
  petriNetDefinition: JSON.parse(JSON.stringify(net.definition)) as SDCPN,
});
