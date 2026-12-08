import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { blockProtocolPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import companies from "./flow-company-outreach/companies.json";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => {} }));

const webId = "00000000-0000-4000-8000-000000000001";
const collisionId = `${webId}~00000000-0000-4000-8000-000000000002`;
const selectedId = `${webId}~00000000-0000-4000-8000-000000000003`;
const companyBaseUrl = "https://example.com/types/entity-type/company/";
const nameBaseUrl = blockProtocolPropertyTypes.name.propertyTypeBaseUrl;

const ontologyType = (title: string, baseUrl: string) => ({
  schema: { title, $id: `${baseUrl}v/1` },
  metadata: { recordId: { baseUrl } },
});

describe("company outreach seeding", () => {
  const originalArgs = process.argv;
  const originalExitCode = process.exitCode;
  let existingIds: string[];
  let savedFlows: { id: string; name: string }[];
  let output: string[];
  let errors: string[];

  beforeEach(() => {
    vi.resetModules();
    existingIds = [collisionId, selectedId];
    savedFlows = [];
    output = [];
    errors = [];
    process.exitCode = 0;
    vi.stubEnv("HASH_API_URL", "https://seed.example.com");
    vi.stubEnv("HASH_SESSION_COOKIE", "test-session");
    vi.spyOn(console, "log").mockImplementation((message: string) => {
      output.push(message);
    });
    vi.spyOn(console, "error").mockImplementation((message: string) => {
      errors.push(message);
    });
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      const { query, variables } = JSON.parse(init.body) as {
        query: string;
        variables: {
          request?: {
            filter: {
              all: { equal?: [{ path: string[] }, { parameter: unknown }] }[];
            };
          };
          definition?: { name: string };
          flowDefinitionEntityId?: string;
        };
      };
      let data: object;
      if (query.includes("sessionAccount")) {
        data = { sessionAccount: { webId } };
      } else if (query.includes("queryPropertyTypes")) {
        data = {
          queryPropertyTypes: {
            propertyTypes: [
              "Industry",
              "Size",
              "Contact Name",
              "Contact Email",
              "Last Contacted",
            ].map((title) =>
              ontologyType(
                title,
                `https://example.com/types/property-type/${title.toLowerCase().replaceAll(" ", "-")}/`,
              ),
            ),
          },
        };
      } else if (query.includes("queryEntityTypes")) {
        data = {
          queryEntityTypes: {
            entityTypes: [ontologyType("Company", companyBaseUrl)],
          },
        };
      } else if (query.includes("queryEntities")) {
        data = {
          queryEntities: {
            entities: variables.request?.filter.all.some(
              ({ equal }) =>
                equal?.[0].path.join(".") === "type.baseUrl" &&
                equal[1].parameter === companyBaseUrl,
            )
              ? companies.map(({ name }) => ({
                  properties: { [nameBaseUrl]: name },
                }))
              : existingIds.map((entityId) => ({
                  properties: { [nameBaseUrl]: "Outreach routing" },
                  metadata: { recordId: { entityId, editionId: "edition-1" } },
                })),
          },
        };
      } else if (variables.definition) {
        const operation = query.includes("updateFlowDefinition")
          ? "updateFlowDefinition"
          : "createFlowDefinition";
        const id = variables.flowDefinitionEntityId ?? selectedId;
        savedFlows.push({ id, name: variables.definition.name });
        data = {
          [operation]: {
            flowDefinitionEntityId: id,
            isRunnable: true,
            diagnostics: [],
          },
        };
      } else {
        throw new Error(`Unexpected request: ${query}`);
      }
      return Response.json({ data });
    });
  });

  afterEach(() => {
    process.argv = originalArgs;
    process.exitCode = originalExitCode;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const run = async (...args: string[]) => {
    process.argv = ["node", "seed", "--only", "Outreach routing", ...args];
    await import("./seed-flow-company-outreach");
  };

  it("stops on a name collision without saving a flow or advertising its URL", async () => {
    await run();

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining("collision")]);
    expect(savedFlows).toEqual([]);
    expect(output.join("\n")).not.toContain("/flows/");
  });

  it("requires an explicit replacement ID instead of replacing a name match", async () => {
    await run("--replace-flow");

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual(["--replace-flow needs a value."]);
    expect(savedFlows).toEqual([]);
  });

  it("replaces only the selected entity when two flows share the name", async () => {
    await run("--replace-flow", selectedId);

    expect(process.exitCode).toBe(0);
    expect(savedFlows).toEqual([{ id: selectedId, name: "Outreach routing" }]);
  });

  it("does not fall back to a name match when the selected entity is missing", async () => {
    existingIds = [collisionId];
    await run("--replace-flow", selectedId);

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining("No flow")]);
    expect(savedFlows).toEqual([]);
    expect(output.join("\n")).not.toContain("/flows/");
  });

  it("still creates a flow when the name is unused", async () => {
    existingIds = [];
    await run();

    expect(process.exitCode).toBe(0);
    expect(savedFlows).toEqual([{ id: selectedId, name: "Outreach routing" }]);
    expect(output.join("\n")).toContain("/flows/");
  });
});
