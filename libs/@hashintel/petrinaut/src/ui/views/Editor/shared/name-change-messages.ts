import {
  isEntityName,
  type EntityNameChanges,
  type RenamedPastedItem,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/** `names` as a message lists them: the first three, then how many more there are. */
const nameUpToThree = (names: readonly string[]): string => {
  const listed = names
    .slice(0, 3)
    .map((name) => `\`${name}\``)
    .join(", ");
  return names.length > 3 ? `${listed} and ${names.length - 3} more` : listed;
};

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

type CodeCarrier = { name: string; checkedInDiagnostics: boolean };

/**
 * The entities of `sdcpn` that carry code, by id. The Diagnostics tab lists
 * the errors of transitions, differential equations and visualizers. The
 * code of a metric or a scenario is checked where it is edited.
 */
const codeCarriersOf = (sdcpn: SDCPN): Map<string, CodeCarrier> => {
  const carriers = new Map<string, CodeCarrier>();
  for (const net of [sdcpn, ...(sdcpn.components ?? [])]) {
    for (const { id, name } of [
      ...net.transitions,
      ...net.differentialEquations,
      ...net.places,
    ]) {
      carriers.set(id, { name, checkedInDiagnostics: true });
    }
  }
  for (const { id, name } of [
    ...(sdcpn.metrics ?? []),
    ...(sdcpn.scenarios ?? []),
  ]) {
    carriers.set(id, { name, checkedInDiagnostics: false });
  }
  return carriers;
};

/**
 * What to say after opening a file where code that reads a former name could
 * not be rewritten. It names the entities of `sdcpn` that hold the code, and
 * points to the Diagnostics tab where the tab checks every piece. Null where
 * all code was rewritten.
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
  const held = unrewritten.map(({ itemId }) => carriers.get(itemId));
  const names = [
    ...new Set(held.flatMap((carrier) => (carrier ? [carrier.name] : []))),
  ];
  const where = names.length > 0 ? `, in ${nameUpToThree(names)}` : "";
  const diagnostics = held.every(
    (carrier) => carrier?.checkedInDiagnostics === true,
  )
    ? " The Diagnostics tab lists the errors."
    : "";
  return `${left}${where}.${diagnostics}`;
};
