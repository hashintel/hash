import {
  coerceToStoredTokenAttributeValue,
  createUserKeyedRecord,
  getOwn,
  type Color,
  type InitialMarking,
  type InitialTokenAttributeValue,
  type SDCPN,
} from "@hashintel/petrinaut-core";

type ColorElement = Color["elements"][number];

type TokenRecord = Record<string, InitialTokenAttributeValue>;

/**
 * Lightweight, decoupled snapshot of every colour type's element schema, per
 * net and then per type id: the id of a type is unique in its net only. The
 * root net is under `null` and a component's net under the component's id.
 * Element objects are copied so later document mutations cannot alias into
 * the snapshot.
 */
export type TypeElementsSnapshot = Map<
  string | null,
  Map<string, ColorElement[]>
>;

/** The nets of a document, each with the key the snapshot holds it under. */
const netsOf = (sdcpn: SDCPN) => [
  { componentId: null, net: sdcpn },
  ...(sdcpn.components ?? []).map((component) => ({
    componentId: component.id,
    net: component,
  })),
];

export function snapshotTypeElements(sdcpn: SDCPN): TypeElementsSnapshot {
  return new Map(
    netsOf(sdcpn).map(({ componentId, net }) => [
      componentId,
      new Map(
        net.types.map((type) => [
          type.id,
          type.elements.map(({ id, type: elementType }) => ({
            id,
            type: elementType,
          })),
        ]),
      ),
    ]),
  );
}

/**
 * The element each of `nextElements` was before, by the id it has now. An
 * element is the one that had its id. A renamed element has an id the type
 * did not have, and stands where an element whose id is gone stood: a rename
 * keeps the order and the length of the list. An added element is absent.
 */
const previousElementsByCurrentId = (
  previousElements: readonly ColorElement[],
  nextElements: readonly ColorElement[],
): Map<string, ColorElement> => {
  const previousById = new Map(
    previousElements.map((element) => [element.id, element]),
  );
  const nextIds = new Set(nextElements.map((element) => element.id));
  const sameLength = previousElements.length === nextElements.length;
  const previousByCurrentId = new Map<string, ColorElement>();
  for (const [index, element] of nextElements.entries()) {
    const kept = previousById.get(element.id);
    const inPlace = previousElements[index];
    if (kept) {
      previousByCurrentId.set(element.id, kept);
    } else if (sameLength && inPlace && !nextIds.has(inPlace.id)) {
      previousByCurrentId.set(element.id, inPlace);
    }
  }
  return previousByCurrentId;
};

/**
 * Whether any element known to the previous snapshot was removed, renamed,
 * or re-typed. Pure additions and reorderings return false: token records
 * are keyed by attribute id, so neither needs migration.
 */
const typeElementsNeedMigration = (
  previousElements: readonly ColorElement[],
  nextElements: readonly ColorElement[],
  previousByCurrentId: ReadonlyMap<string, ColorElement>,
): boolean =>
  previousByCurrentId.size < previousElements.length ||
  nextElements.some((element) => {
    const previous = previousByCurrentId.get(element.id);
    return (
      previous !== undefined &&
      (previous.id !== element.id || previous.type !== element.type)
    );
  });

/**
 * Total coercion of a stored token attribute to `element`'s type. Falls back
 * to the element type's default when coercion throws; `uuid` results are
 * kept as canonical lowercase UUID strings (the JSON-serializable at-rest
 * form the spreadsheet displays).
 */
const coerceStoredValue = (
  element: ColorElement,
  value: unknown,
): InitialTokenAttributeValue =>
  coerceToStoredTokenAttributeValue(
    element,
    value,
    `Initial marking value for element "${element.id}"`,
  );

/**
 * Rebuilds one token record, keyed by attribute id, against the type's new
 * elements: renamed elements are re-keyed, re-typed elements are coerced, and
 * removed elements' keys (and any stale keys) are dropped. Added elements
 * carry over a value already present under their id (otherwise stay absent:
 * readers fall back to defaults). Returns the original record when nothing
 * changed.
 */
const migrateTokenRecord = (
  record: TokenRecord,
  previousByCurrentId: ReadonlyMap<string, ColorElement>,
  nextElements: readonly ColorElement[],
): TokenRecord => {
  // Element ids come from the net definition and `record` from stored
  // session state: no prototype, own-property reads only.
  const migrated: TokenRecord = createUserKeyedRecord();
  for (const element of nextElements) {
    const previous = previousByCurrentId.get(element.id);
    if (!previous) {
      // Added element: carry over an existing value if one is already
      // present under the new id, otherwise leave it absent.
      const existing = getOwn(record, element.id);
      if (existing !== undefined) {
        migrated[element.id] = existing;
      }
      continue;
    }
    // Prefer the pre-rename key; fall back to the new id so hand-edited
    // or already-normalized records don't lose their value on migration.
    const value = getOwn(record, previous.id) ?? getOwn(record, element.id);
    if (previous.type !== element.type) {
      migrated[element.id] = coerceStoredValue(element, value);
    } else if (value !== undefined) {
      migrated[element.id] = value;
    }
  }

  const originalKeys = Object.keys(record);
  const migratedKeys = Object.keys(migrated);
  const unchanged =
    originalKeys.length === migratedKeys.length &&
    migratedKeys.every((key) => record[key] === migrated[key]);
  return unchanged ? record : migrated;
};

/**
 * Migrates a session `initialMarking` after colour type schemas changed
 * (element renamed, re-typed, or removed). Returns the migrated marking, or
 * `null` when nothing needed to change (so callers can skip state updates).
 *
 * A place is migrated by the type of its own net. Uncoloured (`number`)
 * markings and places whose type schema did not change are left untouched.
 */
export function migrateInitialMarkingForTypeChanges({
  initialMarking,
  previousTypeElements,
  sdcpn,
}: {
  initialMarking: InitialMarking;
  previousTypeElements: TypeElementsSnapshot;
  sdcpn: SDCPN;
}): InitialMarking | null {
  let result: InitialMarking | null = null;

  for (const { componentId, net } of netsOf(sdcpn)) {
    const previousTypes = previousTypeElements.get(componentId);

    for (const type of net.types) {
      const previousElements = previousTypes?.get(type.id);
      if (!previousElements) {
        continue;
      }
      const previousByCurrentId = previousElementsByCurrentId(
        previousElements,
        type.elements,
      );
      if (
        !typeElementsNeedMigration(
          previousElements,
          type.elements,
          previousByCurrentId,
        )
      ) {
        continue;
      }

      for (const place of net.places) {
        if (place.colorId !== type.id) {
          continue;
        }
        const marking = (result ?? initialMarking)[place.id];
        if (!Array.isArray(marking)) {
          // Absent, or an uncoloured token count.
          continue;
        }
        let placeChanged = false;
        const migratedRecords: TokenRecord[] = [];
        for (const record of marking) {
          const migrated = migrateTokenRecord(
            record,
            previousByCurrentId,
            type.elements,
          );
          if (migrated !== record) {
            placeChanged = true;
          }
          migratedRecords.push(migrated);
        }
        if (placeChanged) {
          result ??= { ...initialMarking };
          result[place.id] = migratedRecords;
        }
      }
    }
  }

  return result;
}
