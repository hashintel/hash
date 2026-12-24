/**
 * Pi Durable's own storage conformance suite (`@earendil-works/pi-durable/testing`), every case of the installed
 * version, against `PostgresStorage` on a throwaway database the real `migrate` script created, connected as a role
 * granted only row access. Each case gets a storage of its own key in the one shared schema, so the cases also run
 * beside each other's rows, with the same record IDs.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { registerStorageConformance } from "@earendil-works/pi-durable/testing";
import { describe, expect, it } from "vitest";

import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import { useTestDatabase } from "./postgres-test-database.ts";

const schema = "hash_agent";
const { runtimePool } = useTestDatabase({ migrate: true });
let nextKey = 0;

registerStorageConformance(
  { describe, expect, it },
  "PostgresStorage",
  async (use) => {
    const storage = await openPostgresStorage({
      pool: runtimePool(),
      schema,
      key: `conformance-${nextKey++}`,
    });
    try {
      await use(storage);
    } finally {
      await storage.close(BACKGROUND_CONTEXT);
    }
  },
);
