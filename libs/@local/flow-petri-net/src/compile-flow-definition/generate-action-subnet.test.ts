import { describe, expect, it } from "vitest";

import { checkEntityIds } from "@hashintel/petrinaut-core";
import { compilePetrinautModel } from "@hashintel/petrinaut-core/compiled-model";
import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";

import {
  generateActionSubnetName,
  generateDonePortKey,
  generateGaveUpPortKey,
  generateInputPortKey,
  generateOneOfPayloadColorKey,
  generateOutputPortKey,
  generatePayloadColorKey,
  generateStartPortKey,
  generateSubnetElementKey,
  getFlowNetElementId,
} from "../flow-net-keys.js";
import { generateActionSubnet } from "./generate-action-subnet.js";

import type { FlowNetIds, SubnetMetadata } from "../flow-net-metadata.js";
import type { Component, Place, SDCPN } from "@hashintel/petrinaut-core";
import type {
  ActionDefinition,
  FlowActionDefinitionId,
} from "@local/hash-isomorphic-utils/flows/types";

/** The id of the element of a subnet built under `key`, if the subnet has one. */
const idOf = (subnet: Component, key: string): string | undefined =>
  (subnet.metadata?.ids as FlowNetIds | undefined)?.[key];

/** Checks Petrinaut builds a net with one instance of `subnet`, kernels included, and accepts every id in it. */
const expectBuildsInPetrinaut = (subnet: Component) => {
  const sdcpn: SDCPN = {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [subnet],
    componentInstances: [
      {
        id: "Step",
        component: { id: subnet.id },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
  };

  expect(checkEntityIds(sdcpn)).toEqual([]);
  expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
};

describe("generateActionSubnet", () => {
  /*
   * An action with derived kinds gets a subnet per combination of the kinds connected to its kind sources: each is
   * given the first kind it accepts.
   */
  const firstResolvedKinds = (
    actionDefinition: ActionDefinition<FlowActionDefinitionId>,
  ) => {
    const kindSourceNames = new Set(
      [...actionDefinition.inputs, ...actionDefinition.outputs].flatMap(
        (inputOrOutput) =>
          "kindFrom" in inputOrOutput ? [inputOrOutput.kindFrom] : [],
      ),
    );

    return Object.fromEntries(
      actionDefinition.inputs.flatMap((input) => {
        const [firstKind] =
          "oneOfPayloadKinds" in input ? input.oneOfPayloadKinds : [];

        return kindSourceNames.has(input.name) && firstKind
          ? [[input.name, firstKind] as const]
          : [];
      }),
    );
  };

  for (const actionDefinition of Object.values(actionDefinitions)) {
    describe(actionDefinition.actionDefinitionId, () => {
      const resolvedKinds = firstResolvedKinds(actionDefinition);
      const subnetName = generateActionSubnetName(
        actionDefinition.actionDefinitionId,
        resolvedKinds,
      );

      it("has an in port per input, and an out port per output and for succeeding and giving up", async () => {
        const subnet = await generateActionSubnet(
          actionDefinition,
          resolvedKinds,
        );

        const portDirections = (
          places: readonly Pick<Place, "id" | "portDirection">[],
        ) =>
          Object.fromEntries(
            places.map(({ id, portDirection }) => [id, portDirection]),
          );

        expect(
          portDirections(subnet.places.filter(({ isPort }) => isPort)),
        ).toEqual(
          portDirections([
            ...(actionDefinition.inputs.length > 0
              ? actionDefinition.inputs.map(({ name }) =>
                  generateInputPortKey(subnetName, name),
                )
              : [generateStartPortKey(subnetName)]
            ).map((key) => ({
              id: getFlowNetElementId(subnet, key),
              portDirection: "in" as const,
            })),
            ...[
              ...actionDefinition.outputs.map(({ name }) =>
                generateOutputPortKey(subnetName, name),
              ),
              generateDonePortKey(subnetName),
              generateGaveUpPortKey(subnetName),
            ].map((key) => ({
              id: getFlowNetElementId(subnet, key),
              portDirection: "out" as const,
            })),
          ]),
        );
        expect((subnet.metadata as SubnetMetadata).subnetName).toBe(subnetName);
      });

      it("builds in Petrinaut", async () => {
        const subnet = await generateActionSubnet(
          actionDefinition,
          resolvedKinds,
        );
        const colorIds = new Set(subnet.types.map(({ id }) => id));

        for (const place of subnet.places) {
          expect(colorIds, place.id).toContain(place.colorId);
        }

        expectBuildsInPetrinaut(subnet);
      });
    });
  }

  it("starts once every input port has a token, and loops on failure until giving up", async () => {
    const subnet = await generateActionSubnet(
      actionDefinitions.persistEntities,
    );

    const arcsOf = (transitionKey: string) => {
      const transition = subnet.transitions.find(
        ({ id }) => id === idOf(subnet, transitionKey),
      );

      return {
        from: transition?.inputArcs.map(({ endpoint }) =>
          endpoint?.kind === "place" ? endpoint.placeId : null,
        ),
        to: transition?.outputArcs.map(({ endpoint }) =>
          endpoint?.kind === "place" ? endpoint.placeId : null,
        ),
      };
    };

    expect(
      arcsOf(generateSubnetElementKey("t", "persistEntities", "startAttempt")),
    ).toEqual({
      from: ["ProposedEntities", "Draft"],
      to: ["InProgress"],
    });
    expect(
      arcsOf(
        generateSubnetElementKey("t", "persistEntities", "succeedAttempt"),
      ),
    ).toEqual({
      from: ["InProgress"],
      to: ["PersistedEntities", "FailedEntityProposals", "Done"],
    });
    expect(
      arcsOf(generateSubnetElementKey("t", "persistEntities", "retryAttempt")),
    ).toEqual({
      from: ["Failed"],
      to: ["InProgress"],
    });
    expect(
      arcsOf(generateSubnetElementKey("t", "persistEntities", "giveUp")),
    ).toEqual({
      from: ["Failed"],
      to: ["GaveUp"],
    });

    /* Each place is under the key the root net looks it up by, and each transition's id is its role. */
    expect(subnet.metadata?.ids).toMatchObject({
      [generateInputPortKey("persistEntities", "proposedEntities")]:
        "ProposedEntities",
      [generateInputPortKey("persistEntities", "draft")]: "Draft",
      [generateSubnetElementKey("p", "persistEntities", "inProgress")]:
        "InProgress",
      [generateSubnetElementKey("p", "persistEntities", "failed")]: "Failed",
      [generateOutputPortKey("persistEntities", "persistedEntities")]:
        "PersistedEntities",
      [generateOutputPortKey("persistEntities", "failedEntityProposals")]:
        "FailedEntityProposals",
      [generateDonePortKey("persistEntities")]: "Done",
      [generateGaveUpPortKey("persistEntities")]: "GaveUp",
      [generateSubnetElementKey("t", "persistEntities", "startAttempt")]:
        "StartAttempt",
      [generateSubnetElementKey("t", "persistEntities", "succeedAttempt")]:
        "SucceedAttempt",
      [generateSubnetElementKey("t", "persistEntities", "failAttempt")]:
        "FailAttempt",
      [generateSubnetElementKey("t", "persistEntities", "retryAttempt")]:
        "RetryAttempt",
      [generateSubnetElementKey("t", "persistEntities", "giveUp")]: "GiveUp",
    });
  });

  it("gives the Done port an id apart from an output called Done, as kernels address places by id", async () => {
    const subnet = await generateActionSubnet({
      kind: "action",
      actionDefinitionId: "finish" as FlowActionDefinitionId,
      name: "Finish",
      description: "",
      activitySettings: {
        startToCloseTimeoutSeconds: 60,
        handlesCancellation: false,
      },
      inputs: [],
      outputs: [
        { name: "Done", payloadKind: "Text", array: false, required: true },
      ],
    } satisfies ActionDefinition<FlowActionDefinitionId>);

    expect(idOf(subnet, generateOutputPortKey("finish", "Done"))).toBe("Done");
    expect(idOf(subnet, generateDonePortKey("finish"))).toBe("Done2");
    expect(subnet.places.map(({ id }) => id)).toEqual(
      expect.arrayContaining(["Done", "Done2"]),
    );
    expect(
      subnet.transitions.find(
        ({ id }) =>
          id ===
          idOf(
            subnet,
            generateSubnetElementKey("t", "finish", "succeedAttempt"),
          ),
      )?.transitionKernelCode,
    ).toContain('"Done2": [');
    expectBuildsInPetrinaut(subnet);
  });

  it("types the ports of an action with derived kinds by the kinds resolved for a step", async () => {
    const findAction = {
      kind: "action",
      actionDefinitionId: "find",
      name: "Find",
      description: "",
      inputs: [
        {
          name: "items",
          oneOfPayloadKinds: ["Text", "PersistedEntityMetadata"],
          array: true,
          required: true,
        },
        { name: "fallback", kindFrom: "items", array: false, required: false },
      ],
      outputs: [
        { name: "match", kindFrom: "items", array: false, required: false },
      ],
    } as unknown as ActionDefinition<FlowActionDefinitionId>;

    const resolvedKinds = { items: "PersistedEntityMetadata" } as const;
    const subnetName = generateActionSubnetName("find", resolvedKinds);

    const subnet = await generateActionSubnet(findAction, resolvedKinds);

    const portColor = (portKey: string) =>
      subnet.places.find(({ id }) => id === idOf(subnet, portKey))?.colorId;
    const colorId = (array: boolean) =>
      idOf(subnet, generatePayloadColorKey("PersistedEntityMetadata", array));

    expect(subnetName).not.toBe(generateActionSubnetName("find"));
    /* The subnet's id is made from its name, and its metadata keeps the name its keys are prefixed with. */
    expect(subnet.id).toBe("FindPersistedEntityMetadata");
    expect((subnet.metadata as SubnetMetadata).subnetName).toBe(subnetName);
    expect([colorId(true), colorId(false)]).toEqual([
      "PersistedEntityMetadataArray",
      "PersistedEntityMetadata",
    ]);
    expect(portColor(generateInputPortKey(subnetName, "items"))).toBe(
      colorId(true),
    );
    expect(portColor(generateInputPortKey(subnetName, "fallback"))).toBe(
      colorId(false),
    );
    expect(portColor(generateOutputPortKey(subnetName, "match"))).toBe(
      colorId(false),
    );

    await expect(generateActionSubnet(findAction)).rejects.toThrow(
      "isn't resolved",
    );
  });
  it("types an input accepting several kinds by all of them, when no other input or output takes its kind", async () => {
    const subnetName = generateActionSubnetName("inferEntitiesFromContent");

    const subnet = await generateActionSubnet(
      actionDefinitions.inferEntitiesFromContent,
    );

    const contentColorId = subnet.places.find(
      ({ id }) =>
        id === idOf(subnet, generateInputPortKey(subnetName, "content")),
    )?.colorId;

    expect(contentColorId).toBe("TextOrWebPage");
    expect(contentColorId).toBe(
      idOf(subnet, generateOneOfPayloadColorKey(["Text", "WebPage"], false)),
    );
    expect(
      subnet.types
        .find(({ id }) => id === contentColorId)
        ?.elements.map(({ id }) => id),
    ).toContain("kind");
  });
});
