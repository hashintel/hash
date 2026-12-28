import {
  isEntityName,
  type EntityNameChanges,
  type RenamedPastedItem,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/** `items` as a message lists them: the first three, then how many more there are. */
const upToThree = (items: readonly string[]): string => {
  const listed = items.slice(0, 3).join(", ");
  return items.length > 3 ? `${listed} and ${items.length - 3} more` : listed;
};

const quoted = (name: string): string => `\`${name}\``;

const nameUpToThree = (names: readonly string[]): string =>
  upToThree(names.map(quoted));

/**
 * Whether a pasted item only took a number: the name it came with is one of
 * its kind, so the net had it. Any other was put in the form of its kind.
 */
const wasNumbered = ({ type, from }: RenamedPastedItem): boolean =>
  isEntityName(type, from);

/**
 * What to say after a paste that changed names, or null where every pasted
 * item kept the name it came with.
 */
export const pastedNamesMessage = (
  renamedItems: readonly RenamedPastedItem[],
): string | null => {
  const [first] = renamedItems;
  if (first === undefined) {
    return null;
  }
  if (renamedItems.length === 1) {
    return `Pasted \`${first.from}\` as \`${first.to}\``;
  }
  const change = renamedItems.every(wasNumbered) ? "numbered" : "changed";
  return `${renamedItems.length} pasted names were ${change}: ${nameUpToThree(
    renamedItems.map(({ to }) => to),
  )}`;
};

/**
 * What to say after opening a file whose names did not all follow the rule
 * of their kind. Null where every name of the file stood.
 */
export const changedNamesMessage = (
  nameChanges: EntityNameChanges | null,
): string | null => {
  const count = nameChanges?.renamed.length ?? 0;
  if (count === 0) {
    return null;
  }
  return `${
    count === 1 ? "1 name in this file was" : `${count} names in this file were`
  } changed to fit: put in the right case, shortened or numbered.`;
};

type CodeCarrier = {
  /** The entity as a message names it. */
  label: string;
  checkedInDiagnostics: boolean;
};

type Named = { id: string; name: string };

/**
 * The entities of `sdcpn` that carry code, by id. The Diagnostics tab lists
 * the errors of the transitions, differential equations and visualizers of
 * the root net, and of the metrics and constraints of the document. It checks
 * no code of a component, and the code of a scenario is checked where it is
 * edited.
 */
const codeCarriersOf = (sdcpn: SDCPN): Map<string, CodeCarrier> => {
  const carriers = new Map<string, CodeCarrier>();
  const carry = (
    entities: readonly Named[],
    label: (name: string) => string,
    checkedInDiagnostics: boolean,
  ) => {
    for (const { id, name } of entities) {
      carriers.set(id, { label: label(name), checkedInDiagnostics });
    }
  };
  const withCode = (
    net: Pick<SDCPN, "transitions" | "differentialEquations" | "places">,
  ) => [...net.transitions, ...net.differentialEquations, ...net.places];
  carry(
    [
      ...withCode(sdcpn),
      ...(sdcpn.metrics ?? []),
      ...(sdcpn.constraints ?? []),
    ],
    quoted,
    true,
  );
  for (const component of sdcpn.components ?? []) {
    // A name is one of its net alone, so the component is named with it.
    carry(
      withCode(component),
      (name) => `${quoted(name)} of component ${quoted(component.name)}`,
      false,
    );
  }
  carry(sdcpn.scenarios ?? [], quoted, false);
  return carriers;
};

/**
 * What to say after opening a file where code that reads a former name could
 * not be rewritten. It names the entities of `sdcpn` that hold the code, and
 * points to the Diagnostics tab where the tab checks every piece that now
 * reads a name that is gone. Code left for a name two entities shared may
 * read the one that kept it and run as written, so for it the message says
 * what to check. Null where all code was rewritten.
 */
export const unrewrittenCodeMessage = (
  nameChanges: EntityNameChanges | null,
  sdcpn: SDCPN,
): string | null => {
  const unrewritten = nameChanges?.unrewritten ?? [];
  if (unrewritten.length === 0) {
    return null;
  }
  const left =
    unrewritten.length === 1
      ? "1 piece of code still reads a former name and was left as written"
      : `${unrewritten.length} pieces of code still read a former name and were left as written`;
  const carriers = codeCarriersOf(sdcpn);
  const labels = [
    ...new Set(
      unrewritten.flatMap(({ itemId }) => carriers.get(itemId)?.label ?? []),
    ),
  ];
  const where = labels.length > 0 ? `, in ${upToThree(labels)}` : "";
  const broken = unrewritten.filter(
    (code) => !(code.cause === "shared name" && code.resolves),
  );
  const inDiagnostics =
    broken.length > 0 &&
    broken.every(
      ({ itemId }) => carriers.get(itemId)?.checkedInDiagnostics === true,
    );
  const next = [
    inDiagnostics ? " The Diagnostics tab lists the errors." : "",
    unrewritten.some(({ cause }) => cause === "shared name")
      ? " Where two objects shared a name, check which of them the code means."
      : "",
  ].join("");
  return `${left}${where}.${next}`;
};
