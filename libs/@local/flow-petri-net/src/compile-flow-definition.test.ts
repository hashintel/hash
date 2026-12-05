import { describe, expect, it } from "vitest";

import {
  checkComposition,
  checkEntityIds,
  findFusionWithMember,
  getArcEndpoint,
  migrateSDCPN,
  parseSDCPNFile,
  serializeSDCPN,
} from "@hashintel/petrinaut-core";
import { compilePetrinautModel } from "@hashintel/petrinaut-core/compiled-model";
import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";
import { ftseInvestorsFlow } from "@local/hash-isomorphic-utils/flows/definitions/ftse-investors-flow-definition";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";

import { compileFlowDefinition } from "./compile-flow-definition.js";
import {
  failedStepRunsPlaceKey,
  generateCopyOutputTransitionKey,
  generateCopyPlaceKey,
  generateDonePlaceKey,
  generateGaveUpPortKey,
  generateInputConsumerKey,
  generateInputPartConsumerKey,
  generateInputPortKey,
  generateInputValueKey,
  generateInstanceKey,
  generateItemValueKey,
  generateIteratorPlaceKey,
  generateOutputPortKey,
  generateOutputValueKey,
  generatePayloadColorKey,
  generatePendingPlaceKey,
  generateStepTransitionKey,
  generateValuePlaceKey,
  getFlowNetElementId,
} from "./flow-net-keys.js";
import {
  fileFlowDefinition,
  forEachFlowDefinition,
  hardcodedFlowDefinitions,
  ifPathsFlowDefinition,
  sharedOutputFlowDefinition,
} from "./testing/flow-definitions.js";

import type {
  FlowNetIds,
  SubnetMetadata,
  TransitionMetadata,
} from "./flow-net-metadata.js";
import type { ArcEndpoint, JsonValue, SDCPN } from "@hashintel/petrinaut-core";
import type {
  ActionStepDefinition,
  FlowDefinition,
  PayloadKind,
  StepInputSource,
} from "@local/hash-isomorphic-utils/flows/types";

const roleOf = (transition: SDCPN["transitions"][number]) =>
  transition.metadata?.role;

/** The root net, or a subnet: each records the ids of its elements by key. */
type Net = { metadata?: Record<string, JsonValue> };

const idsOf = (net: Net) => (net.metadata?.ids ?? {}) as FlowNetIds;

/** The id of the element of a net built under `key`, e.g. `t.startStep.1`, if the net has one. */
const idOf = (net: Net, key: string): string | undefined => idsOf(net)[key];

/** The key the element of a net with this id was built under. */
const keyOf = (net: Net, id: string) =>
  Object.entries(idsOf(net)).find(([, idOfKey]) => idOfKey === id)?.[0];

/** Finds the place, transition or instance of a net built under `key`. */
const byKey =
  (net: Net, key: string) =>
  ({ id }: { id: string }) =>
    id === idOf(net, key);

const placeEndpointOf = (sdcpn: SDCPN, key: string) =>
  ({ kind: "place", placeId: getFlowNetElementId(sdcpn, key) }) as const;

/** The subnet a step's instance is an instance of. */
const subnetOf = (sdcpn: SDCPN, stepId: string) => {
  const instance = sdcpn.componentInstances?.find(
    byKey(sdcpn, generateInstanceKey(stepId)),
  );

  return sdcpn.components?.find(({ id }) => id === instance?.component.id);
};

/** Every action step of a definition, including those inside `forEach` steps. */
const actionStepsOf = (
  steps: FlowDefinition["steps"],
): ActionStepDefinition[] =>
  steps.flatMap((step) =>
    step.kind === "action" ? [step] : actionStepsOf(step.steps),
  );

/**
 * The kinds a colour's tokens may carry, from the key it was built under: `color.Text`, `color.Text[]`, or
 * `color.oneOf(Text|WebPage)`.
 */
const kindsOfColorKey = (key: string) =>
  key
    .replace(/^color\./, "")
    .replace(/\[\]$/, "")
    .replace(/^oneOf\((.*)\)$/, "$1")
    .split("|") as PayloadKind[];

/** The key of the colour of a place of the root net, or of a port of a step's instance. */
const colorKeyAt = (sdcpn: SDCPN, endpoint: ArcEndpoint) => {
  if (endpoint.kind === "place") {
    const place = sdcpn.places.find(({ id }) => id === endpoint.placeId);

    return place?.colorId ? keyOf(sdcpn, place.colorId) : undefined;
  }

  const instance = sdcpn.componentInstances?.find(
    ({ id }) => id === endpoint.componentInstanceId,
  );
  const subnet = sdcpn.components?.find(
    ({ id }) => id === instance?.component.id,
  );
  const port = subnet?.places.find(({ id }) => id === endpoint.portPlaceId);

  return subnet && port?.colorId ? keyOf(subnet, port.colorId) : undefined;
};

/** The key of the colour of the port a step's instance takes an input through. */
const inputPortColorKey = (sdcpn: SDCPN, stepId: string, inputName: string) => {
  const subnet = subnetOf(sdcpn, stepId);

  if (!subnet) {
    return undefined;
  }

  const { subnetName } = subnet.metadata as SubnetMetadata;
  const port = subnet.places.find(
    byKey(subnet, generateInputPortKey(subnetName, inputName)),
  );

  return port?.isPort && port.colorId ? keyOf(subnet, port.colorId) : undefined;
};

/** The ids of the root net's places, transitions, colours and instances, which must all differ. */
const elementIdsOf = (sdcpn: SDCPN) => [
  ...sdcpn.places.map(({ id }) => id),
  ...sdcpn.transitions.map(({ id }) => id),
  ...sdcpn.types.map(({ id }) => id),
  ...(sdcpn.componentInstances ?? []).map(({ id }) => id),
];

const portEndpointOf = (sdcpn: SDCPN, stepId: string, portKey: string) =>
  ({
    kind: "componentPort",
    componentInstanceId: getFlowNetElementId(
      sdcpn,
      generateInstanceKey(stepId),
    ),
    portPlaceId: getFlowNetElementId(subnetOf(sdcpn, stepId) ?? {}, portKey),
  }) as const;

describe("compileFlowDefinition", () => {
  it("finds the hardcoded flows", () => {
    expect(hardcodedFlowDefinitions.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        "goalFlow",
        "manualBrowserInferenceFlow",
        "ftseInvestorsFlow",
      ]),
    );
  });

  for (const [name, flowDefinition] of hardcodedFlowDefinitions) {
    describe(name, () => {
      it("compiles to a net Petrinaut can import and build", async () => {
        const sdcpn = await compileFlowDefinition(flowDefinition);

        const imported = parseSDCPNFile(
          JSON.parse(
            serializeSDCPN({
              petriNetDefinition: sdcpn,
              title: flowDefinition.name,
              format: "json",
            }),
          ),
        );

        expect(imported.ok).toBe(true);
        expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
      });

      it("has only ids Petrinaut accepts, so loading it in Petrinaut leaves its ids as they are", async () => {
        const sdcpn = await compileFlowDefinition(flowDefinition);

        /* Every id is one of its kind, and no two elements of a net share one: kernels address places by id. */
        expect(checkEntityIds(sdcpn)).toEqual([]);
        expect(migrateSDCPN(sdcpn).idMigration).toBeNull();

        const ids = elementIdsOf(sdcpn);
        expect(new Set(ids).size).toBe(ids.length);
      });

      it("records the id of every element by its key", async () => {
        const sdcpn = await compileFlowDefinition(flowDefinition);

        expect(Object.values(idsOf(sdcpn)).sort()).toEqual(
          [
            ...elementIdsOf(sdcpn),
            ...(sdcpn.components ?? []).map(({ id }) => id),
          ].sort(),
        );

        for (const subnet of sdcpn.components ?? []) {
          expect(Object.values(idsOf(subnet)).sort(), subnet.id).toEqual(
            [
              ...subnet.places.map(({ id }) => id),
              ...subnet.transitions.map(({ id }) => id),
              ...subnet.types.map(({ id }) => id),
            ].sort(),
          );
        }
      });

      it("feeds each input port a value of a kind the port accepts", async () => {
        const sdcpn = await compileFlowDefinition(flowDefinition);
        const shapes = createStepShapeResolver(flowDefinition);

        for (const step of actionStepsOf(flowDefinition.steps)) {
          for (const inputName of Object.keys(step.inputs)) {
            const kind = shapes.getInputKind(step.stepId, inputName);
            const colorKey = inputPortColorKey(sdcpn, step.stepId, inputName);

            expect(kind, `${step.stepId}.${inputName}`).not.toBeNull();
            expect(
              kindsOfColorKey(colorKey ?? ""),
              `${step.stepId}.${inputName}`,
            ).toContain(kind);
          }
        }
      });

      it("finds each flow output at a place or port of its kind", async () => {
        const sdcpn = await compileFlowDefinition(flowDefinition);
        const shapes = createStepShapeResolver(flowDefinition);

        const flowOutputs = sdcpn.metadata?.flowOutputs as Record<
          string,
          ArcEndpoint
        >;

        for (const output of flowDefinition.outputs) {
          const shape = shapes.getStepOutputShape(
            output.stepId,
            output.outputName,
          );
          const endpoint = flowOutputs[output.name];

          expect(endpoint, output.name).toBeDefined();
          expect(shape, output.name).toBeDefined();
          expect(colorKeyAt(sdcpn, endpoint!), output.name).toBe(
            generatePayloadColorKey(shape!.payloadKind, shape!.array),
          );
        }
      });
    });
  }

  it.each([
    ...hardcodedFlowDefinitions,
    ["fileFlowDefinition", fileFlowDefinition],
    ["forEachFlowDefinition", forEachFlowDefinition],
    ["ifPathsFlowDefinition", ifPathsFlowDefinition],
    ["sharedOutputFlowDefinition", sharedOutputFlowDefinition],
  ] as const)(
    "fuses %s's ports into places that pass Petrinaut's composition checks",
    async (_, flowDefinition) => {
      const sdcpn = await compileFlowDefinition(flowDefinition, {
        layout: false,
      });

      expect(sdcpn.fusions?.length).toBeGreaterThan(0);

      /* A fusion is its members alone: it has no id. */
      for (const fusion of sdcpn.fusions ?? []) {
        expect(Object.keys(fusion)).toEqual(["members"]);
      }

      expect(
        checkComposition(sdcpn).filter(({ severity }) => severity !== "info"),
      ).toEqual([]);
    },
  );

  it("fuses every action step's GaveUp port with FailedStepRuns, including a forEach step's", async () => {
    const sdcpn = await compileFlowDefinition(
      ftseInvestorsFlow.flowDefinition,
      { layout: false },
    );

    expect(
      findFusionWithMember(
        sdcpn,
        placeEndpointOf(sdcpn, failedStepRunsPlaceKey),
      )?.members,
    ).toEqual([
      ...(
        [
          ["1", "researchEntities"],
          ["2", "persistEntities"],
          ["3.1", "researchEntities"],
          ["3.2", "persistEntities"],
          ["4", "answerQuestion"],
        ] as const
      ).map(([stepId, actionDefinitionId]) =>
        portEndpointOf(
          sdcpn,
          stepId,
          generateGaveUpPortKey(actionDefinitionId),
        ),
      ),
      placeEndpointOf(sdcpn, failedStepRunsPlaceKey),
    ]);
  });

  it("gives every place, transition and instance a distinct id, whatever the step ids", async () => {
    /* A step id can be any string without the step run id separator, including the key of a place. */
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "step-named-like-a-place",
          name: "Step named like a place",
          description:
            "A step whose id is the key of the failed step runs place",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const getFile = step(failedStepRunsPlaceKey, actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: { url: inputs.url },
          });

          return { outputs: { fileEntity: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );

    const ids = elementIdsOf(sdcpn);

    expect(new Set(ids).size).toBe(ids.length);
    expect(checkEntityIds(sdcpn)).toEqual([]);
    expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
  });

  it("keeps a step's output apart from a nested step's, whichever their names", async () => {
    /* Step `a` collects `b.fileEntity`, and the step inside it is `a.b`, whose output is `fileEntity`. */
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "dotted-names",
          name: "Dotted names",
          description:
            "A collected output and a nested step's output that join to the same dotted name",
          inputs: { urls: flowInput("Text", { array: true }) },
        },
        ({ inputs, forEach }) => {
          const files = forEach("a", inputs.urls, {
            description: "Retrieve each file",
            collectAs: "b.fileEntity",
            steps: (url, scope) =>
              scope.step("a.b", actions.getFileFromUrl, {
                description: "Retrieve the file",
                inputs: { url },
              }).outputs.fileEntity,
          });

          return { outputs: { files } };
        },
      ).flowDefinition,
    );

    /* Both outputs' places are labelled `output.a.b.fileEntity` but for a `~`, and kernels address places by id. */
    const ids = elementIdsOf(sdcpn);
    expect(new Set(ids).size).toBe(ids.length);
    expect(checkEntityIds(sdcpn)).toEqual([]);

    const collected = placeEndpointOf(
      sdcpn,
      generateValuePlaceKey(generateOutputValueKey("a", "b.fileEntity")),
    );

    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("finishCollecting", "a")),
      )?.outputArcs,
    ).toContainEqual({ endpoint: collected, weight: 1 });
    expect(
      (sdcpn.metadata?.flowOutputs as Record<string, unknown>).files,
    ).toEqual(collected);
  });

  it("says where a run's flow inputs and first Pending tokens go", async () => {
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "run-start",
          name: "Run start",
          description:
            "An input two steps consume and one reads, and a forEach",
          inputs: {
            url: flowInput("Text"),
            urls: flowInput("Text", { array: true }),
          },
        },
        ({ inputs, step, forEach }) => {
          for (const stepId of ["a", "b"]) {
            step(stepId, actions.getFileFromUrl, {
              description: "Retrieve the file",
              inputs: { url: inputs.url.consume() },
            });
          }
          const read = step("c", actions.getFileFromUrl, {
            description: "Retrieve the file again",
            inputs: { url: inputs.url },
          });
          const files = forEach("each", inputs.urls, {
            description: "Retrieve each file",
            collectAs: "files",
            steps: (url, scope) =>
              scope.step("inner", actions.getFileFromUrl, {
                description: "Retrieve the file",
                inputs: { url },
              }).outputs.fileEntity,
          });

          return { outputs: { file: read.outputs.fileEntity, files } };
        },
      ).flowDefinition,
    );

    expect(sdcpn.metadata?.flowInputs).toEqual({
      url: [
        placeEndpointOf(
          sdcpn,
          generateValuePlaceKey(generateInputValueKey("url")),
        ),
        placeEndpointOf(
          sdcpn,
          generateCopyPlaceKey(
            generateInputValueKey("url"),
            generateInputConsumerKey("a", "url"),
          ),
        ),
        placeEndpointOf(
          sdcpn,
          generateCopyPlaceKey(
            generateInputValueKey("url"),
            generateInputConsumerKey("b", "url"),
          ),
        ),
      ],
      urls: [
        placeEndpointOf(
          sdcpn,
          generateValuePlaceKey(generateInputValueKey("urls")),
        ),
      ],
    });
    /* Only the top-level steps: a step inside a forEach gets its Pending token when an item starts. */
    expect(sdcpn.metadata?.pendingAtStart).toEqual(
      ["a", "b", "c", "each"].map((stepId) =>
        placeEndpointOf(sdcpn, generatePendingPlaceKey(stepId)),
      ),
    );
  });

  it("keeps a copy apart from a value whose key it would otherwise share", async () => {
    /* Step `a` consumes `url`, whose copy for `a.url` must not be the input named `url~a.url`. */
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "copy-named-like-an-input",
          name: "Copy named like an input",
          description: "An input whose name is that of another input's copy",
          inputs: {
            url: flowInput("Text"),
            "url~a.url": flowInput("Text"),
          },
        },
        ({ inputs, step }) => {
          const getFile = step("a", actions.getFileFromUrl, {
            description: "Retrieve the file",
            inputs: {
              url: inputs.url.consume(),
              description: inputs["url~a.url"],
            },
          });

          return { outputs: { fileEntity: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );

    const ids = elementIdsOf(sdcpn);
    expect(new Set(ids).size).toBe(ids.length);
    expect(checkEntityIds(sdcpn)).toEqual([]);

    expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
  });

  it("builds a flow whose inputs share a label", async () => {
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "inputs-sharing-a-label",
          name: "Inputs sharing a label",
          description: "Two inputs labelled the same",
          inputs: {
            sourceUrl: flowInput("Text", { label: "URL" }),
            backupUrl: flowInput("Text", { label: "URL" }),
          },
        },
        ({ inputs, step }) => {
          const getFile = step("1", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: { url: inputs.sourceUrl, description: inputs.backupUrl },
          });

          return { outputs: { fileEntity: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );

    expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
  });

  it("records which value each input of a step takes", async () => {
    const compileWithInputsSwapped = (swapped: boolean) =>
      compileFlowDefinition(
        defineFlow(
          {
            flowDefinitionId: "two-text-inputs",
            name: "Two text inputs",
            description: "Two values of one kind, connected either way round",
            inputs: { a: flowInput("Text"), b: flowInput("Text") },
          },
          ({ inputs, step }) => {
            const getFile = step("1", actions.getFileFromUrl, {
              description: "Retrieve the file from the URL",
              inputs: swapped
                ? { url: inputs.b, description: inputs.a }
                : { url: inputs.a, description: inputs.b },
            });

            return { outputs: { fileEntity: getFile.outputs.fileEntity } };
          },
        ).flowDefinition,
      );

    const inputSourcesOf = (sdcpn: SDCPN) =>
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startStep", "1")),
      )?.metadata?.inputSources;

    const sdcpn = await compileWithInputsSwapped(false);
    const swapped = await compileWithInputsSwapped(true);

    expect(inputSourcesOf(sdcpn)).toEqual({
      url: {
        kind: "value",
        from: placeEndpointOf(
          sdcpn,
          generateValuePlaceKey(generateInputValueKey("a")),
        ),
        access: "read",
      },
      description: {
        kind: "value",
        from: placeEndpointOf(
          sdcpn,
          generateValuePlaceKey(generateInputValueKey("b")),
        ),
        access: "read",
      },
      displayName: { kind: "absent" },
    });
    expect(inputSourcesOf(swapped)).toMatchObject({
      url: {
        from: placeEndpointOf(
          swapped,
          generateValuePlaceKey(generateInputValueKey("b")),
        ),
      },
      description: {
        from: placeEndpointOf(
          swapped,
          generateValuePlaceKey(generateInputValueKey("a")),
        ),
      },
    });
  });

  it("takes every value a step's properties are built from, and records where each is held", async () => {
    const nameUrl = "https://example.com/types/property-type/name/";
    const bioUrl = "https://example.com/types/property-type/bio/";
    const scoreUrl = "https://example.com/types/property-type/score/";
    const textId = "https://example.com/types/data-type/text/v/1";

    const properties = {
      kind: "properties",
      values: [
        {
          propertyBaseUrl: nameUrl,
          dataTypeId: textId,
          from: { kind: "flow-input", inputName: "name" },
        },
        /* Consumed, and a flow output too, so the step takes its own copy. */
        {
          propertyBaseUrl: bioUrl,
          dataTypeId: textId,
          from: {
            kind: "step-output",
            stepId: "answer",
            outputName: "explanation",
            access: "consume",
          },
        },
        {
          propertyBaseUrl: scoreUrl,
          dataTypeId: "https://example.com/types/data-type/number/v/1",
          from: { kind: "constant", payload: { kind: "Number", value: 3 } },
        },
      ],
    } satisfies StepInputSource;

    const sdcpn = await compileFlowDefinition({
      name: "Create from an answer",
      description: "",
      inputs: [
        { name: "name", payloadKind: "Text", array: false, required: true },
      ],
      steps: [
        {
          kind: "action",
          stepId: "answer",
          actionDefinitionId: "answerQuestion",
          description: "",
          inputs: { question: { kind: "flow-input", inputName: "name" } },
        },
        {
          kind: "action",
          stepId: "create",
          actionDefinitionId: "createEntity",
          description: "",
          inputs: {
            entityTypeIds: {
              kind: "constant",
              payload: {
                kind: "VersionedUrl",
                value: ["https://example.com/types/entity-type/person/v/1"],
              },
            },
            properties,
          },
        },
      ],
      outputs: [{ name: "bio", stepId: "answer", outputName: "explanation" }],
    });

    const startCreate = sdcpn.transitions.find(
      byKey(sdcpn, generateStepTransitionKey("startStep", "create")),
    );

    const name = placeEndpointOf(
      sdcpn,
      generateValuePlaceKey(generateInputValueKey("name")),
    );
    /* The second of the values the properties take. */
    const bioCopy = placeEndpointOf(
      sdcpn,
      generateCopyPlaceKey(
        generateOutputValueKey("answer", "explanation"),
        generateInputPartConsumerKey("create", "properties", 1),
      ),
    );

    expect(
      startCreate?.inputArcs.map((arc) => [getArcEndpoint(arc), arc.type]),
    ).toEqual([
      [placeEndpointOf(sdcpn, generatePendingPlaceKey("create")), "standard"],
      [name, "read"],
      [bioCopy, "standard"],
    ]);
    /* Each by its position among the values. The fixed score isn't a part the step takes: the source gives it. */
    expect(
      (startCreate?.metadata as { inputSources: Record<string, unknown> })
        .inputSources.properties,
    ).toEqual({
      kind: "built",
      source: properties,
      parts: {
        0: { kind: "value", from: name, access: "read" },
        1: { kind: "value", from: bioCopy, access: "consume" },
      },
    });
    expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
  });

  it("keeps a step's inputs apart from what another step waits on, whatever their ids", async () => {
    const getFileStep = (stepId: string): ActionStepDefinition => ({
      kind: "action",
      stepId,
      actionDefinitionId: "getFileFromUrl",
      description: "",
      inputs: { url: { kind: "flow-input", inputName: "url" } },
    });

    const sdcpn = await compileFlowDefinition({
      name: "Step ids with dots",
      description: "",
      inputs: [
        { name: "url", payloadKind: "Text", array: false, required: true },
      ],
      steps: [
        getFileStep("url"),
        getFileStep("x.runAfter"),
        { ...getFileStep("x"), runAfter: [{ stepId: "url" }] },
      ],
      outputs: [],
    });

    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startStep", "x.runAfter")),
      )?.metadata?.inputSources,
    ).toMatchObject({
      url: {
        from: placeEndpointOf(
          sdcpn,
          generateValuePlaceKey(generateInputValueKey("url")),
        ),
      },
    });
  });

  it("waits for a step on a path on that path's output, and for a step after the if on its Done port", async () => {
    const sdcpn = await compileFlowDefinition({
      ...ifPathsFlowDefinition,
      steps: [
        ...ifPathsFlowDefinition.steps,
        {
          kind: "action",
          stepId: "afterCheck",
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: { url: { kind: "flow-input", inputName: "url" } },
          runAfter: [{ stepId: "check" }],
        },
      ],
    });

    const startOf = (stepId: string) =>
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startStep", stepId)),
      );
    const readsOf = (stepId: string) =>
      startOf(stepId)
        ?.inputArcs.filter(({ type }) => type === "read")
        .map((arc) => getArcEndpoint(arc));
    const pathsOf = (stepId: string) =>
      (
        startOf(stepId)?.metadata as
          | Extract<TransitionMetadata, { role: "startStep" }>
          | undefined
      )?.paths;

    /* What the endpoints hold: the flow input, and the places `check`'s outputs and Done port are fused with. */
    const url = placeEndpointOf(
      sdcpn,
      generateValuePlaceKey(generateInputValueKey("url")),
    );
    const checkOutput = (outputName: string) =>
      placeEndpointOf(
        sdcpn,
        generateValuePlaceKey(generateOutputValueKey("check", outputName)),
      );
    const checkDone = placeEndpointOf(sdcpn, generateDonePlaceKey("check"));

    /* No reads its path's output, and lists it as a path. */
    expect(readsOf("no")).toEqual([url, checkOutput("false")]);
    expect(pathsOf("no")).toEqual([checkOutput("false")]);

    /* Yes also takes its value from its path's output, through the same arc, which is still a path. */
    expect(readsOf("yes")).toEqual([checkOutput("true")]);
    expect(pathsOf("yes")).toEqual([checkOutput("true")]);

    /* A step after the if, on neither path, reads the place its Done port is fused with, whichever path it took. */
    expect(readsOf("afterCheck")).toEqual([url, checkDone]);
    expect(pathsOf("afterCheck")).toBeUndefined();

    expect(findFusionWithMember(sdcpn, checkDone)?.members).toEqual([
      expect.objectContaining({
        componentInstanceId: idOf(sdcpn, generateInstanceKey("check")),
      }),
      checkDone,
    ]);
  });

  it("waits for an action on its Done port, without copying an output another step consumes", async () => {
    const [check] = ifPathsFlowDefinition.steps;

    const sdcpn = await compileFlowDefinition({
      ...ifPathsFlowDefinition,
      steps: [
        check!,
        {
          kind: "action",
          stepId: "take",
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: {
            url: {
              kind: "step-output",
              stepId: "check",
              outputName: "true",
              access: "consume",
              whenMissing: "skip",
            },
          },
        },
        {
          kind: "action",
          stepId: "follow",
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: { url: { kind: "flow-input", inputName: "url" } },
          runAfter: [{ stepId: "check" }],
        },
      ],
    });

    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startStep", "follow")),
      )?.inputArcs,
    ).toContainEqual({
      endpoint: placeEndpointOf(sdcpn, generateDonePlaceKey("check")),
      weight: 1,
      type: "read",
    });
    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateCopyOutputTransitionKey("check", "true")),
      ),
    ).toBeUndefined();
    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startStep", "take")),
      )?.inputArcs,
    ).toContainEqual({
      endpoint: placeEndpointOf(
        sdcpn,
        generateValuePlaceKey(generateOutputValueKey("check", "true")),
      ),
      weight: 1,
      type: "standard",
    });
  });

  it("keeps a path's output where a step that runs after the path reads it, when another step consumes it", async () => {
    const [check] = ifPathsFlowDefinition.steps;

    const sdcpn = await compileFlowDefinition({
      ...ifPathsFlowDefinition,
      steps: [
        check!,
        {
          kind: "action",
          stepId: "take",
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: {
            url: {
              kind: "step-output",
              stepId: "check",
              outputName: "true",
              access: "consume",
              whenMissing: "skip",
            },
          },
        },
        {
          kind: "action",
          stepId: "follow",
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: { url: { kind: "flow-input", inputName: "url" } },
          runAfter: [{ stepId: "check", outputName: "true" }],
        },
      ],
    });

    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startStep", "follow")),
      )?.inputArcs,
    ).toContainEqual({
      endpoint: placeEndpointOf(
        sdcpn,
        generateValuePlaceKey(generateOutputValueKey("check", "true")),
      ),
      weight: 1,
      type: "read",
    });
  });

  it("gives each step inside a forEach that consumes the item a copy of its own", async () => {
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "item-consumed-twice",
          name: "Item consumed twice",
          description: "Two steps inside a forEach both consume its item",
          inputs: { urls: flowInput("Text", { array: true }) },
        },
        ({ inputs, forEach }) => {
          const files = forEach("each", inputs.urls, {
            description: "Retrieve each file twice",
            collectAs: "files",
            steps: (url, scope) => {
              const first = scope.step("a", actions.getFileFromUrl, {
                description: "Retrieve the file",
                inputs: { url: url.consume() },
              });
              scope.step("b", actions.getFileFromUrl, {
                description: "Retrieve the file again",
                inputs: { url: url.consume() },
              });

              return first.outputs.fileEntity;
            },
          });

          return { outputs: { files } };
        },
      ).flowDefinition,
    );

    const copyFor = (stepId: string) =>
      placeEndpointOf(
        sdcpn,
        generateCopyPlaceKey(
          generateItemValueKey("each"),
          generateInputConsumerKey(stepId, "url"),
        ),
      );

    expect(
      sdcpn.transitions
        .find(byKey(sdcpn, generateStepTransitionKey("startItem", "each")))
        ?.outputArcs.map(({ endpoint }) => endpoint),
    ).toEqual(expect.arrayContaining([copyFor("a"), copyFor("b")]));

    for (const stepId of ["a", "b"]) {
      expect(
        sdcpn.transitions.find(
          byKey(sdcpn, generateStepTransitionKey("startStep", stepId)),
        )?.inputArcs,
      ).toContainEqual({
        endpoint: copyFor(stepId),
        weight: 1,
        type: "standard",
      });
    }

    expect(() => compilePetrinautModel({ sdcpn })).not.toThrow();
  });

  it("compiles deterministically", async () => {
    expect(
      await compileFlowDefinition(ftseInvestorsFlow.flowDefinition),
    ).toEqual(await compileFlowDefinition(ftseInvestorsFlow.flowDefinition));
  });

  it("gives each step's instance its retry count, or the default", async () => {
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "save-files-from-urls",
          name: "Save files from URLs",
          description: "Save two files from URLs to HASH",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const retried = step("retried", actions.getFileFromUrl, {
            description: "Retrieve a file, retrying up to 5 times",
            inputs: { url: inputs.url },
            retryCount: 5,
          });
          const notRetried = step("default", actions.getFileFromUrl, {
            description: "Retrieve a file",
            inputs: { url: inputs.url },
          });

          return {
            outputs: {
              retried: retried.outputs.fileEntity,
              default: notRetried.outputs.fileEntity,
            },
          };
        },
      ).flowDefinition,
    );

    const maxRetriesOf = (stepId: string) =>
      Object.values(
        sdcpn.componentInstances?.find(
          byKey(sdcpn, generateInstanceKey(stepId)),
        )?.parameterValues ?? {},
      );

    expect(maxRetriesOf("retried")).toEqual(["5"]);
    expect(maxRetriesOf("default")).toEqual(["3"]);
  });

  it("iterates over a forEach step's array and joins its items", async () => {
    const sdcpn = await compileFlowDefinition(ftseInvestorsFlow.flowDefinition);

    const forEachTransitions = sdcpn.transitions
      .filter(({ metadata }) => metadata?.stepId === "3")
      .map((transition) => [transition.id, roleOf(transition)]);

    expect(forEachTransitions).toEqual([
      [
        idOf(sdcpn, generateStepTransitionKey("startForEach", "3")),
        "startForEach",
      ],
      [idOf(sdcpn, generateStepTransitionKey("startItem", "3")), "startItem"],
      [
        idOf(sdcpn, generateStepTransitionKey("startCollecting", "3")),
        "startCollecting",
      ],
      [
        idOf(sdcpn, generateStepTransitionKey("collectItem", "3")),
        "collectItem",
      ],
      [
        idOf(sdcpn, generateStepTransitionKey("finishCollecting", "3")),
        "finishCollecting",
      ],
    ]);

    /* It iterates over step 2's output, read from the place its port is fused with. */
    expect(
      sdcpn.transitions.find(
        byKey(sdcpn, generateStepTransitionKey("startForEach", "3")),
      )?.metadata?.array,
    ).toEqual(
      placeEndpointOf(
        sdcpn,
        generateValuePlaceKey(generateOutputValueKey("2", "persistedEntities")),
      ),
    );

    const startItem = sdcpn.transitions.find(
      byKey(sdcpn, generateStepTransitionKey("startItem", "3")),
    );

    /* Each item starts both nested steps. */
    expect(startItem?.outputArcs.map(({ endpoint }) => endpoint)).toEqual([
      placeEndpointOf(sdcpn, generateIteratorPlaceKey("3")),
      placeEndpointOf(sdcpn, generateValuePlaceKey(generateItemValueKey("3"))),
      placeEndpointOf(sdcpn, generatePendingPlaceKey("3.1")),
      placeEndpointOf(sdcpn, generatePendingPlaceKey("3.2")),
    ]);

    /* The draft flag is read by every item, never consumed. */
    const persistInvestors = sdcpn.transitions.find(
      byKey(sdcpn, generateStepTransitionKey("startStep", "3.2")),
    );

    expect(persistInvestors?.inputArcs).toContainEqual({
      endpoint: placeEndpointOf(
        sdcpn,
        generateValuePlaceKey(generateInputValueKey("draft")),
      ),
      weight: 1,
      type: "read",
    });
  });

  describe("routing a step's output", () => {
    /**
     * A flow whose `research` step's `proposedEntities` output goes to a `persistEntities` step per entry of
     * `accesses`, read or consumed, and optionally out of the flow.
     */
    const compileWithConsumers = (
      accesses: ("read" | "consume")[],
      { asFlowOutput = false } = {},
    ) =>
      compileFlowDefinition(
        defineFlow(
          {
            flowDefinitionId: "routing",
            name: "Routing",
            description: "One output, taken by any number of steps",
            inputs: { prompt: flowInput("Text") },
          },
          ({ inputs, step }) => {
            const research = step("research", actions.researchEntities, {
              description: "",
              inputs: { prompt: inputs.prompt },
            });

            const { proposedEntities } = research.outputs;

            for (const [index, access] of accesses.entries()) {
              step(`persist${index}`, actions.persistEntities, {
                description: "",
                inputs: {
                  proposedEntities:
                    access === "read"
                      ? proposedEntities.read()
                      : proposedEntities.consume(),
                },
              });
            }

            const outputs: Record<string, typeof proposedEntities> =
              asFlowOutput ? { proposedEntities } : {};

            return { outputs };
          },
        ).flowDefinition,
      );

    const outputPort = (sdcpn: SDCPN) =>
      portEndpointOf(
        sdcpn,
        "research",
        generateOutputPortKey("researchEntities", "proposedEntities"),
      );

    const sharedPlace = (sdcpn: SDCPN) =>
      placeEndpointOf(
        sdcpn,
        generateValuePlaceKey(
          generateOutputValueKey("research", "proposedEntities"),
        ),
      );

    const copyPlace = (sdcpn: SDCPN, stepId: string) =>
      placeEndpointOf(
        sdcpn,
        generateCopyPlaceKey(
          generateOutputValueKey("research", "proposedEntities"),
          generateInputConsumerKey(stepId, "proposedEntities"),
        ),
      );

    const routeInputArc = (sdcpn: SDCPN, stepId: string) =>
      sdcpn.transitions
        .find(byKey(sdcpn, generateStepTransitionKey("startStep", stepId)))
        ?.inputArcs.find(
          ({ endpoint }) =>
            endpoint?.kind !== "place" ||
            endpoint.placeId !== idOf(sdcpn, generatePendingPlaceKey(stepId)),
        );

    const copyTransition = (sdcpn: SDCPN) =>
      sdcpn.transitions.find(
        byKey(
          sdcpn,
          generateCopyOutputTransitionKey("research", "proposedEntities"),
        ),
      );

    it("fuses the output port with a place every reader reads, when nothing consumes it", async () => {
      const sdcpn = await compileWithConsumers(["read", "read"]);

      expect(copyTransition(sdcpn)).toBeUndefined();
      expect(findFusionWithMember(sdcpn, outputPort(sdcpn))?.members).toEqual([
        outputPort(sdcpn),
        sharedPlace(sdcpn),
      ]);

      for (const stepId of ["persist0", "persist1"]) {
        expect(routeInputArc(sdcpn, stepId)).toEqual({
          endpoint: sharedPlace(sdcpn),
          weight: 1,
          type: "read",
        });
      }
    });

    it("fuses the output port with a place a single consumer takes it from", async () => {
      const sdcpn = await compileWithConsumers(["consume"]);

      expect(copyTransition(sdcpn)).toBeUndefined();
      expect(findFusionWithMember(sdcpn, outputPort(sdcpn))?.members).toEqual([
        outputPort(sdcpn),
        sharedPlace(sdcpn),
      ]);

      expect(routeInputArc(sdcpn, "persist0")).toEqual({
        endpoint: sharedPlace(sdcpn),
        weight: 1,
        type: "standard",
      });
    });

    it("fuses the output port with the place of a flow output that nothing consumes", async () => {
      const sdcpn = await compileWithConsumers([], { asFlowOutput: true });

      expect(copyTransition(sdcpn)).toBeUndefined();
      expect(findFusionWithMember(sdcpn, outputPort(sdcpn))?.members).toEqual([
        outputPort(sdcpn),
        sharedPlace(sdcpn),
      ]);
      expect(sdcpn.metadata?.flowOutputs).toEqual({
        proposedEntities: sharedPlace(sdcpn),
      });
    });

    it("copies the output for each consumer, and into a place shared by its readers", async () => {
      const sdcpn = await compileWithConsumers(["consume", "read"]);

      const copy = copyTransition(sdcpn);

      /* `copyOutput` takes the output from the port, so the port can't be fused with a place it puts it in. */
      expect(findFusionWithMember(sdcpn, outputPort(sdcpn))).toBeUndefined();
      expect(copy?.metadata).toMatchObject({
        role: "copyOutput",
        stepId: "research",
        outputName: "proposedEntities",
      });
      expect(copy?.inputArcs.map(({ endpoint }) => endpoint)).toEqual([
        outputPort(sdcpn),
      ]);
      expect(copy?.outputArcs.map(({ endpoint }) => endpoint)).toEqual([
        sharedPlace(sdcpn),
        copyPlace(sdcpn, "persist0"),
      ]);

      expect(routeInputArc(sdcpn, "persist0")).toEqual({
        endpoint: copyPlace(sdcpn, "persist0"),
        weight: 1,
        type: "standard",
      });
      expect(routeInputArc(sdcpn, "persist1")).toEqual({
        endpoint: sharedPlace(sdcpn),
        weight: 1,
        type: "read",
      });
    });

    it("copies the output for each of several consumers", async () => {
      const sdcpn = await compileWithConsumers(["consume", "consume"]);

      expect(
        copyTransition(sdcpn)?.outputArcs.map(({ endpoint }) => endpoint),
      ).toEqual([copyPlace(sdcpn, "persist0"), copyPlace(sdcpn, "persist1")]);
    });

    it("copies a flow output that a step consumes", async () => {
      const sdcpn = await compileWithConsumers(["consume"], {
        asFlowOutput: true,
      });

      expect(
        copyTransition(sdcpn)?.outputArcs.map(({ endpoint }) => endpoint),
      ).toEqual([sharedPlace(sdcpn), copyPlace(sdcpn, "persist0")]);
      expect(sdcpn.metadata?.flowOutputs).toEqual({
        proposedEntities: sharedPlace(sdcpn),
      });
    });

    it("names the step in every transition added for it", async () => {
      const sdcpn = await compileWithConsumers(["consume", "read"]);

      expect(
        sdcpn.transitions.map(({ id, metadata }) => [id, metadata?.stepId]),
      ).toEqual(
        (
          [
            [
              generateCopyOutputTransitionKey("research", "proposedEntities"),
              "research",
            ],
            [generateStepTransitionKey("startStep", "research"), "research"],
            [generateStepTransitionKey("startStep", "persist0"), "persist0"],
            [generateStepTransitionKey("startStep", "persist1"), "persist1"],
          ] satisfies [key: string, stepId: string][]
        ).map(([key, stepId]) => [idOf(sdcpn, key), stepId]),
      );
    });

    /*
     * An id is its element's label in the case of its kind, so it reads as what the element is for. A run's marking
     * is held against these ids, which each net records by key.
     */
    it("gives places, transitions and instances readable ids made from the step ids", async () => {
      const sdcpn = await compileWithConsumers(["consume", "read"]);

      const idsOfKeys = (keys: string[]) => keys.map((key) => idOf(sdcpn, key));

      expect(
        idsOfKeys([
          failedStepRunsPlaceKey,
          generateValuePlaceKey(generateInputValueKey("prompt")),
          generateValuePlaceKey(
            generateOutputValueKey("research", "proposedEntities"),
          ),
          generateCopyPlaceKey(
            generateOutputValueKey("research", "proposedEntities"),
            generateInputConsumerKey("persist0", "proposedEntities"),
          ),
          generatePendingPlaceKey("persist0"),
          generatePendingPlaceKey("persist1"),
          generatePendingPlaceKey("research"),
        ]),
      ).toEqual([
        "FailedStepRuns",
        "InputPrompt",
        "OutputResearchProposedEntities",
        "CopyForPersist0ProposedEntities",
        "PendingPersist0",
        "PendingPersist1",
        "PendingResearch",
      ]);
      expect(sdcpn.places.map(({ id }) => id).sort()).toEqual(
        [
          "FailedStepRuns",
          "InputPrompt",
          "OutputResearchProposedEntities",
          "CopyForPersist0ProposedEntities",
          "PendingPersist0",
          "PendingPersist1",
          "PendingResearch",
        ].sort(),
      );

      expect(
        idsOfKeys([
          generateCopyOutputTransitionKey("research", "proposedEntities"),
          generateStepTransitionKey("startStep", "persist0"),
          generateStepTransitionKey("startStep", "persist1"),
          generateStepTransitionKey("startStep", "research"),
        ]),
      ).toEqual([
        "CopyResearchProposedEntities",
        "StartPersist0",
        "StartPersist1",
        "StartResearch",
      ]);
      expect(sdcpn.transitions.map(({ id }) => id).sort()).toEqual(
        [
          "CopyResearchProposedEntities",
          "StartPersist0",
          "StartPersist1",
          "StartResearch",
        ].sort(),
      );

      expect(sdcpn.componentInstances?.map(({ id }) => id)).toEqual([
        "ResearchResearchEntities",
        "Persist0PersistEntities",
        "Persist1PersistEntities",
      ]);
      expect(
        ["research", "persist0", "persist1"].map((stepId) =>
          idOf(sdcpn, generateInstanceKey(stepId)),
        ),
      ).toEqual(sdcpn.componentInstances?.map(({ id }) => id));
    });

    it("numbers an id another element of the net already has", async () => {
      /* Steps `a.b` and `aB` are both labelled `AB` in an id, as are the places and transitions made for them. */
      const sdcpn = await compileFlowDefinition({
        name: "Step ids that read alike",
        description: "",
        inputs: [
          { name: "url", payloadKind: "Text", array: false, required: true },
        ],
        steps: ["a.b", "aB"].map((stepId) => ({
          kind: "action",
          stepId,
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: { url: { kind: "flow-input", inputName: "url" } },
        })),
        outputs: [],
      });

      expect(
        ["a.b", "aB"].map((stepId) => [
          idOf(sdcpn, generatePendingPlaceKey(stepId)),
          idOf(sdcpn, generateStepTransitionKey("startStep", stepId)),
          idOf(sdcpn, generateInstanceKey(stepId)),
        ]),
      ).toEqual([
        ["PendingAB", "StartAB", "ABGetFileFromUrl"],
        ["PendingAB2", "StartAB2", "ABGetFileFromUrl2"],
      ]);
      expect(checkEntityIds(sdcpn)).toEqual([]);
    });
  });

  it("routes a value into every input port of a step, marking those nothing feeds absent", async () => {
    const sdcpn = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "save-file-from-url",
          name: "Save file from URL",
          description: "Save a file from a URL to HASH",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const getFile = step("1", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: { url: inputs.url },
          });

          return { outputs: { fileEntity: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );

    const startStep = sdcpn.transitions.find(
      byKey(sdcpn, generateStepTransitionKey("startStep", "1")),
    );

    expect(startStep?.outputArcs.map(({ endpoint }) => endpoint)).toEqual(
      actions.getFileFromUrl.inputs.map(({ name }) =>
        portEndpointOf(
          sdcpn,
          "1",
          generateInputPortKey("getFileFromUrl", name),
        ),
      ),
    );

    /* Each line of the kernel produces the token for one port: `"<instance>::<port>": [{ … }]`. */
    const presentByPort: Record<string, boolean> = Object.fromEntries(
      (startStep?.transitionKernelCode ?? "")
        .split("\n")
        .flatMap((line): [string, boolean][] => {
          const match = line.match(
            /"[^"]*::(\w+)": \[\{.*present: (true|false)/,
          );

          return match?.[1] ? [[match[1], match[2] === "true"]] : [];
        }),
    );

    /* A port's id is its input's name in PascalCase. */
    expect(
      actions.getFileFromUrl.inputs.map(({ name }) =>
        idOf(
          subnetOf(sdcpn, "1") ?? {},
          generateInputPortKey("getFileFromUrl", name),
        ),
      ),
    ).toEqual(["Url", "Description", "DisplayName"]);
    expect(presentByPort).toEqual({
      Url: true,
      Description: false,
      DisplayName: false,
    });
  });
});
