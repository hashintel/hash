/**
 * Editor revisions for tests: a Petrinaut document hash's form (SHA-256 as 64
 * lowercase hex digits), named by a label, as the server admits only that form.
 */
import { createHash } from "node:crypto";

/** The revision a test names `label`: SHA-256 of the label, in hex. */
export const revisionOf = (label: string) =>
  createHash("sha256").update(label).digest("hex");
