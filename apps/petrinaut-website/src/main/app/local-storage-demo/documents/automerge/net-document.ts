import { normalizeSDCPN } from "@hashintel/petrinaut-core";

import { Automerge } from "./automerge";

import type { Component, SDCPN } from "@hashintel/petrinaut-core";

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
  /** The net as Core writes one, with every list it can have: see {@link withEveryList}. */
  petriNetDefinition: SDCPN;
};

/** `Item` with the lists it can come without, but for those named `Left`. */
type WithLists<Item, Left extends keyof Item = never> = Item & {
  [
    Key in Exclude<keyof Item, Left> as undefined extends Item[Key]
      ? NonNullable<Item[Key]> extends readonly unknown[]
        ? Key
        : never
      : never
  ]-?: NonNullable<Item[Key]>;
};

/**
 * `net` with an empty list for each one it lacks.
 *
 * Automerge merges the items that two people add to one list. A list that the
 * first item brings along is a value of its own: two people who each add a
 * first metric make two lists, and one of them is lost with what it holds. So
 * a document has all its lists from the start, and never loses one.
 */
export const withEveryList = (net: SDCPN): WithLists<SDCPN> => ({
  ...net,
  scenarios: net.scenarios ?? [],
  metrics: net.metrics ?? [],
  constraints: net.constraints ?? [],
  imports: net.imports ?? [],
  components: (net.components ?? []).map(
    // `implements` stays absent: it is one choice, made in one form.
    (component): WithLists<Component, "implements"> => ({
      ...component,
      componentInstances: component.componentInstances ?? [],
      fusions: component.fusions ?? [],
    }),
  ),
  componentInstances: net.componentInstances ?? [],
  fusions: net.fusions ?? [],
  implementations: net.implementations ?? [],
});

/**
 * The document a net starts as, brought up to date the way Core reads any
 * net. It shares nothing with `definition`.
 */
export const netDocumentOf = (net: {
  title: string;
  definition: SDCPN;
}): NetDocument => ({
  "@patchwork": { type: "petrinaut-petrinet" },
  layoutVersion: netDocumentLayoutVersion,
  title: net.title,
  petriNetDefinition: JSON.parse(
    JSON.stringify(withEveryList(normalizeSDCPN(net.definition))),
  ) as SDCPN,
});

const changeThatStarts = (
  net: { title: string; definition: SDCPN },
  actor: string,
): Automerge.Doc<NetDocument> =>
  Automerge.change(
    Automerge.init<NetDocument>({ actor }),
    { time: 0 },
    (draft) => {
      const first = netDocumentOf(net);
      draft["@patchwork"] = first["@patchwork"];
      draft.layoutVersion = first.layoutVersion;
      draft.title = first.title;
      draft.petriNetDefinition = first.petriNetDefinition;
    },
  );

/**
 * The saved first version of a net's document that depends on nothing but the
 * net. Two tabs that start the document of one net from the same content make
 * the same change, so they start one history. The change is made in the name
 * of the content, so from different content they make two changes, which
 * Automerge merges.
 */
export const firstVersionOf = (net: {
  title: string;
  definition: SDCPN;
}): Uint8Array => {
  const [contentHash] = Automerge.getHeads(
    changeThatStarts(net, "00".repeat(16)),
  );
  if (contentHash === undefined) {
    throw new Error("A net's first version has no change");
  }
  // An actor id is 16 bytes, and a change's hash is 32.
  return Automerge.save(changeThatStarts(net, contentHash.slice(0, 32)));
};
