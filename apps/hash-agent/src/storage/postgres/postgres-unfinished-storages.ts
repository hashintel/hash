import { postgresTables } from "./postgres-migrations.ts";
import { all, type Executor } from "./postgres-queries.ts";

/** The key of each storage holding a task that is not `terminal`, once each. Reads only: it claims no storage. */
export const unfinishedStorageKeys = async (
  executor: Executor,
  schema: string,
): Promise<string[]> => {
  const tables = postgresTables(schema);
  const rows = await all<{ storage_key: string }>(
    executor,
    `SELECT storage_key FROM ${tables.storages}
      WHERE storage_id IN (SELECT storage_id FROM ${tables.tasks} WHERE status <> 'terminal')
      ORDER BY storage_id`,
    [],
  );
  return rows.map(({ storage_key: storageKey }) => storageKey);
};
