import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  blockProtocolDataTypes,
  blockProtocolPropertyTypes,
  systemDataTypes,
  systemEntityTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import companies from "./flow-company-outreach/companies.json";

import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => {} }));

const webId = "00000000-0000-4000-8000-000000000001";
const collisionId = `${webId}~00000000-0000-4000-8000-000000000002`;
const selectedId = `${webId}~00000000-0000-4000-8000-000000000003`;
const companyBaseUrl = "https://example.com/types/entity-type/company/";
const nameBaseUrl = blockProtocolPropertyTypes.name.propertyTypeBaseUrl;

const ontologyType = (title: string, baseUrl: string, dataTypeId?: string) => ({
  schema: {
    title,
    $id: `${baseUrl}v/1`,
    ...(dataTypeId ? { oneOf: [{ $ref: dataTypeId }] } : {}),
  },
  metadata: { recordId: { baseUrl } },
});

const propertyTypeUrl = (slug: string) =>
  `https://example.com/@seed/types/property-type/${slug}/`;

const propertyDataTypes = {
  Industry: blockProtocolDataTypes.text.dataTypeId,
  Size: blockProtocolDataTypes.number.dataTypeId,
  "Contact Name": blockProtocolDataTypes.text.dataTypeId,
  "Contact Email": systemDataTypes.email.dataTypeId,
  "Last Contacted": systemDataTypes.date.dataTypeId,
};

describe("company outreach seeding", () => {
  const originalArgs = process.argv;
  const originalExitCode = process.exitCode;
  let existingIds: string[];
  let propertyTypes: ReturnType<typeof ontologyType>[];
  let activeScheduleIds: string[];
  let savedFlows: { id: string; name: string }[];
  let savedDefinitions: FlowDefinition[];
  let output: string[];
  let errors: string[];

  beforeEach(() => {
    vi.resetModules();
    existingIds = [collisionId, selectedId];
    propertyTypes = Object.entries(propertyDataTypes).map(
      ([title, dataTypeId]) =>
        ontologyType(
          title,
          propertyTypeUrl(title.toLowerCase().replaceAll(" ", "-")),
          dataTypeId,
        ),
    );
    activeScheduleIds = [];
    savedFlows = [];
    savedDefinitions = [];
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
          definition?: FlowDefinition;
          flowDefinitionEntityId?: string;
        };
      };
      let data: object;
      if (query.includes("sessionAccount")) {
        data = { sessionAccount: { webId } };
      } else if (query.includes("queryPropertyTypes")) {
        data = { queryPropertyTypes: { propertyTypes } };
      } else if (query.includes("queryEntityTypes")) {
        data = {
          queryEntityTypes: {
            entityTypes: [ontologyType("Company", companyBaseUrl)],
          },
        };
      } else if (query.includes("queryEntities")) {
        const isOfType = (baseUrl: string) =>
          variables.request?.filter.all.some(
            ({ equal }) =>
              equal?.[0].path.join(".") === "type.baseUrl" &&
              equal[1].parameter === baseUrl,
          );
        data = {
          queryEntities: {
            entities: isOfType(systemEntityTypes.flowSchedule.entityTypeBaseUrl)
              ? activeScheduleIds.map((entityId) => ({
                  properties: {},
                  metadata: { recordId: { entityId, editionId: "edition-1" } },
                }))
              : isOfType(companyBaseUrl)
                ? companies.map(({ name }) => ({
                    properties: { [nameBaseUrl]: name },
                  }))
                : existingIds.map((entityId) => ({
                    properties: { [nameBaseUrl]: "Outreach routing" },
                    metadata: {
                      recordId: { entityId, editionId: "edition-1" },
                    },
                  })),
          },
        };
      } else if (variables.definition) {
        const operation = query.includes("updateFlowDefinition")
          ? "updateFlowDefinition"
          : "createFlowDefinition";
        const id = variables.flowDefinitionEntityId ?? selectedId;
        savedFlows.push({ id, name: variables.definition.name });
        savedDefinitions.push(variables.definition);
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

  it("refuses to replace a flow that active schedules still run", async () => {
    activeScheduleIds = [`${webId}~00000000-0000-4000-8000-000000000004`];
    await run("--replace-flow", selectedId);

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining("active schedule")]);
    expect(savedFlows).toEqual([]);
  });

  it("refuses a Contact Email title on another property", async () => {
    existingIds = [];
    propertyTypes = propertyTypes.map((propertyType) =>
      propertyType.schema.title === "Contact Email"
        ? ontologyType(
            "Contact Email",
            propertyTypeUrl("contact-name"),
            systemDataTypes.email.dataTypeId,
          )
        : propertyType,
    );
    await run();

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining("Contact Email")]);
    expect(savedFlows).toEqual([]);
  });

  it("refuses a Contact Email property without the Email data type", async () => {
    existingIds = [];
    propertyTypes = propertyTypes.map((propertyType) =>
      propertyType.schema.title === "Contact Email"
        ? ontologyType(
            "Contact Email",
            propertyTypeUrl("contact-email"),
            blockProtocolDataTypes.text.dataTypeId,
          )
        : propertyType,
    );
    await run();

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining("Contact Email")]);
    expect(savedFlows).toEqual([]);
  });

  it("does not fall back to a name match when the selected entity is missing", async () => {
    existingIds = [collisionId];
    await run("--replace-flow", selectedId);

    expect(process.exitCode).toBe(1);
    expect(errors).toEqual([expect.stringContaining("No flow")]);
    expect(savedFlows).toEqual([]);
    expect(output.join("\n")).not.toContain("/flows/");
  });

  it("seeds only Outreach approval, which sends a lead's draft only on Approved and asks whoever started the run", async () => {
    existingIds = [];
    process.argv = ["node", "seed", "--only", "Outreach approval"];
    await import("./seed-flow-company-outreach");

    expect(errors).toEqual([]);
    expect(savedFlows).toEqual([{ id: selectedId, name: "Outreach approval" }]);

    const forEachLead = savedDefinitions[0]?.steps.find(
      ({ stepId }) => stepId === "forEachLead",
    );
    const steps = Object.fromEntries(
      (forEachLead?.kind === "for-each" ? forEachLead.steps : []).map(
        (step) => [step.stepId, step],
      ),
    );

    expect(steps.sendEmail).toMatchObject({
      actionDefinitionId: "sendEmail",
      runAfter: [{ stepId: "askToSend", outputName: "approved" }],
      inputs: {
        to: { stepId: "readContactEmail", outputName: "value" },
        body: { stepId: "draftEmail", outputName: "body" },
      },
    });
    expect(steps.askToSend).toMatchObject({
      actionDefinitionId: "askAPerson",
      inputs: {
        context: { stepId: "draftEmail", outputName: "body" },
        entities: { kind: "item" },
      },
    });
    /* Without assignees, it asks the user the run acts for. */
    expect(steps.askToSend).not.toHaveProperty("inputs.assignees");
    /* Nothing runs on Rejected, so it ends that lead. */
    expect(
      Object.values(steps).flatMap(({ runAfter }) => runAfter ?? []),
    ).not.toContainEqual(expect.objectContaining({ outputName: "rejected" }));
  });

  it("still creates a flow when the name is unused", async () => {
    existingIds = [];
    await run();

    expect(process.exitCode).toBe(0);
    expect(savedFlows).toEqual([{ id: selectedId, name: "Outreach routing" }]);
    expect(output.join("\n")).toContain("/flows/");
  });
});
