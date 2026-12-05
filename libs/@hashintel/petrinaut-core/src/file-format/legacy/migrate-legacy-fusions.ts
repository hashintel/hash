/**
 * Reads documents written when a fusion had an id. Such a document gives
 * each fusion an `id`, a `name` before ids were readable, and an optional
 * `description`. A fusion is its members and nothing else, so those keys go.
 * A fusion that lists no member goes too: it joins nothing, and with no
 * member nothing can say which fusion it is. Nothing writes these keys: this
 * module is the one place that knows them.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const formerKeys = ["id", "name", "description"];

const hasFormerKeys = (fusion: Record<string, unknown>): boolean =>
  formerKeys.some((key) => key in fusion);

const isEmpty = (fusion: unknown): boolean =>
  isRecord(fusion) &&
  Array.isArray(fusion.members) &&
  fusion.members.length === 0;

/** The fusion with its members alone, or the fusion itself when it has no other key to drop. */
const migrateFusion = (fusion: unknown): unknown => {
  if (!isRecord(fusion) || !hasFormerKeys(fusion)) {
    return fusion;
  }
  const { id: _id, name: _name, description: _description, ...rest } = fusion;
  return rest;
};

const migrateFusionsOf = (net: unknown): unknown => {
  if (!isRecord(net) || !Array.isArray(net.fusions)) {
    return net;
  }
  const stored: unknown[] = net.fusions;
  const fusions = stored
    .filter((fusion) => !isEmpty(fusion))
    .map(migrateFusion);
  const unchanged =
    fusions.length === stored.length &&
    fusions.every((fusion, index) => fusion === stored[index]);
  return unchanged ? net : { ...net, fusions };
};

/**
 * Brings the fusions of a document, in the root net and in each component,
 * to the current shape: `members` alone. Takes whatever was stored or parsed,
 * so it reads no more of the shape than these keys. Returns a current
 * document itself. Expects components under `components`:
 * `migrateLegacyComponentKeys` comes first.
 */
export const migrateLegacyFusions = <Document>(
  document: Document,
): Document => {
  const root = migrateFusionsOf(document);
  if (!isRecord(root) || !Array.isArray(root.components)) {
    return root as Document;
  }
  const stored: unknown[] = root.components;
  const components = stored.map(migrateFusionsOf);
  return components.every((component, index) => component === stored[index])
    ? (root as Document)
    : ({ ...root, components } as Document);
};
