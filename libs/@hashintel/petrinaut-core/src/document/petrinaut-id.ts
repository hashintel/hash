/**
 * Petrinaut id helpers. A Petrinaut id is a lowercase UUID. The id of a net
 * (a document's `PetrinautDocHandle.id`) is one, and so are the ids of what
 * is not part of a net: a session, an experiment, a run. A net id in any
 * other form is converted with {@link toPetrinautId}, so the same id always
 * names the same net.
 *
 * The entities of a net have readable ids instead: see
 * `validation/entity-id.ts`. A document saved before they did held a
 * Petrinaut id for each, and `toPetrinautId` still says which.
 */

import { v4 as uuidv4, v5 as uuidv5 } from "uuid";
import { z } from "zod";

import { isUuidString } from "../tokens/uuid";

/**
 * UUIDv5 namespace under which non-UUID ids are converted. This value MUST
 * NEVER change: converted ids are persisted in documents, URLs and host
 * storage, and a new namespace would silently remap every one of them.
 */
const PETRINAUT_ID_NAMESPACE = "f346239e-b5e3-53b6-bb7e-297046d1ac64";

/** Whether `value` is a Petrinaut id: a UUID string in lowercase. */
export const isPetrinautId = (value: unknown): value is string =>
  isUuidString(value) && value === value.toLowerCase();

/**
 * Converts any id to a Petrinaut id: a UUID is lowercased, anything else becomes
 * its UUIDv5 under {@link PETRINAUT_ID_NAMESPACE}. Deterministic and
 * idempotent.
 */
export const toPetrinautId = (id: string): string =>
  isUuidString(id) ? id.toLowerCase() : uuidv5(id, PETRINAUT_ID_NAMESPACE);

/** A fresh random Petrinaut id. */
export const generatePetrinautId = (): string => uuidv4();

/** An id in any form, converted to a Petrinaut id when parsed. */
export const petrinautIdSchema = z.string().min(1).overwrite(toPetrinautId);
