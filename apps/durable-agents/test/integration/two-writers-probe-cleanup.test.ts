/** The two-writers probe drops a scenario's schema even when its storage fails to open before the scenario runs. */
import { Pool } from "pg";
import { afterAll, expect, it } from "vitest";

import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { openPostgresStorage } from "../../src/storage/postgres/postgres-storage";
import { runScenario } from "./two-writers-probe/routing";

const admin = new Pool({ ...postgresConfigFromEnvironment(), max: 1 });

afterAll(async () => {
  await admin.end();
});

it("drops the scenario's schema when the read-only observer fails to open", async () => {
  const schemas: string[] = [];
  const failingObserver: typeof openPostgresStorage = async (options) => {
    schemas.push(options.schema);
    if (options.readOnly === true) throw new Error("The observer failed.");
    return openPostgresStorage(options);
  };

  await expect(
    runScenario(
      { name: "observer fails", route: () => "A" },
      { openStorage: failingObserver },
    ),
  ).rejects.toThrow("The observer failed.");

  const [schema] = schemas;
  expect(schema).toMatch(/^pi_durable_probe_/);
  const found = await admin.query(
    "SELECT 1 FROM information_schema.schemata WHERE schema_name = $1",
    [schema],
  );
  expect(found.rowCount).toBe(0);
});
