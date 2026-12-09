import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";
import {
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { defineScenario } from "../scenario.js";

import type { EntityQuery } from "@local/hash-isomorphic-utils/flows/types";

const flightNumber = systemPropertyTypes.flightNumber.propertyTypeBaseUrl;
const iataCode = systemPropertyTypes.iataCode.propertyTypeBaseUrl;
const altitude = systemPropertyTypes.altitude.propertyTypeBaseUrl;
const isOnGround = systemPropertyTypes.isOnGround.propertyTypeBaseUrl;
const flightDate = systemPropertyTypes.flightDate.propertyTypeBaseUrl;
const flightStatus = systemPropertyTypes.flightStatus.propertyTypeBaseUrl;

const entityProperty = (propertyTypeBaseUrl: typeof iataCode) =>
  constant("EntityProperty", {
    kind: "entityProperty",
    propertyTypeBaseUrl,
  });

const readFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000001984",
    name: "Read entity properties",
    description:
      "Read Text, Number, Boolean and Date properties from seeded Flights, skip a step when a property is missing, and read inside a forEach",
    inputs: {
      query: flowInput("EntityQuery"),
      textProperty: flowInput("EntityProperty"),
    },
  },
  ({ inputs, step, forEach }) => {
    const found = step("found", actions.queryEntities, {
      description: "Find the Flights with the run's tag",
      inputs: { query: inputs.query },
    });

    const byAltitude = step("byAltitude", actions.orderBy, {
      description: "Sort the Flights by altitude, lowest first",
      inputs: {
        items: found.outputs.entities,
        sortBy: constant("SortKey", {
          subject: {
            kind: "entityProperty",
            propertyTypeBaseUrl: altitude,
            payloadKind: "Number",
          },
          direction: "ascending",
        }),
      },
    });

    const lowest = step("lowest", actions.find, {
      description: "Pick the lowest Flight",
      inputs: { items: byAltitude.outputs.items },
    });

    const readText = step("readText", actions.readEntity, {
      description: "Read its IATA code from a flow-input property",
      inputs: {
        entityId: lowest.outputs.match.orSkip(),
        property: inputs.textProperty,
      },
      typeArguments: { T: "Text" },
    });

    const readNumber = step("readNumber", actions.readEntity, {
      description: "Read its altitude (0)",
      inputs: {
        entityId: lowest.outputs.match.orSkip(),
        property: entityProperty(altitude),
      },
      typeArguments: { T: "Number" },
    });

    const readBoolean = step("readBoolean", actions.readEntity, {
      description: "Read whether it is on the ground (false)",
      inputs: {
        entityId: lowest.outputs.match.orSkip(),
        property: entityProperty(isOnGround),
      },
      typeArguments: { T: "Boolean" },
    });

    const readDate = step("readDate", actions.readEntity, {
      description: "Read its flight date",
      inputs: {
        entityId: lowest.outputs.match.orSkip(),
        property: entityProperty(flightDate),
      },
      typeArguments: { T: "Date" },
    });

    const readMissing = step("readMissing", actions.readEntity, {
      description: "Read its flight status, which is absent",
      inputs: {
        entityId: lowest.outputs.match.orSkip(),
        property: entityProperty(flightStatus),
      },
      typeArguments: { T: "Text" },
    });

    step("whenStatusPresent", actions.takeFirst, {
      description: "Only runs when the flight status is present",
      inputs: {
        items: readMissing.outputs.value.orSkip().wrap(),
        count: constant("Number", 1),
      },
    });

    forEach("eachFlight", byAltitude.outputs.items, {
      description: "Read each Flight's status",
      collectAs: "flights",
      steps: (flight, scope) => {
        const status = scope.step("readStatus", actions.readEntity, {
          description: "Read the Flight's status",
          inputs: {
            entityId: flight,
            property: entityProperty(flightStatus),
          },
          typeArguments: { T: "Text" },
        });

        scope.step("wrapStatus", actions.takeFirst, {
          description: "Only runs when the Flight has a status",
          inputs: {
            items: status.outputs.value.orSkip().wrap(),
            count: constant("Number", 1),
          },
        });

        return scope.step("keepFlight", actions.takeFirst, {
          description: "Pass the Flight ID through to collect",
          inputs: { items: flight.wrap(), count: constant("Number", 1) },
        }).outputs.items;
      },
    });

    return {
      outputs: {
        iataCode: readText.outputs.value,
        altitude: readNumber.outputs.value,
        isOnGround: readBoolean.outputs.value,
        flightDate: readDate.outputs.value,
      },
    };
  },
);

const mismatchFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000001985",
    name: "Read entity kind mismatch",
    description: "Fails when the property value does not match type argument T",
    inputs: {
      query: flowInput("EntityQuery"),
    },
  },
  ({ inputs, step }) => {
    const found = step("found", actions.queryEntities, {
      description: "Find a tagged Flight",
      inputs: { query: inputs.query },
    });

    const first = step("first", actions.find, {
      description: "Pick the first Flight",
      inputs: { items: found.outputs.entities },
    });

    const wrong = step("readWrongKind", actions.readEntity, {
      description: "Read a Text property with T = Number",
      inputs: {
        entityId: first.outputs.match.orSkip(),
        property: entityProperty(iataCode),
      },
      typeArguments: { T: "Number" },
      retryCount: 1,
    });

    step("afterWrongKind", actions.takeFirst, {
      description:
        "Must not run or skip when Read entity fails rather than finding a missing value",
      inputs: {
        items: wrong.outputs.value.orSkip().wrap(),
        count: constant("Number", 1),
      },
    });

    return { outputs: {} };
  },
);

const taggedFlights = (runTag: string): EntityQuery => ({
  filter: {
    all: [
      {
        equal: [
          { path: ["type", "baseUrl"] },
          { parameter: systemEntityTypes.flight.entityTypeBaseUrl },
        ],
      },
      {
        equal: [{ path: ["properties", flightNumber] }, { parameter: runTag }],
      },
    ],
  },
});

export const scenario = defineScenario({
  name: "Read entity on seeded Flights",
  purpose:
    "Reads Text, Number (0), Boolean (false) and Date properties with type parameter T, skips downstream steps when a property is missing (both top-level and inside forEach), accepts a non-constant property input, and fails when the stored value does not match T.",
  seed: ({ runTag }) => [
    {
      entityTypeId: systemEntityTypes.flight.entityTypeId,
      properties: {
        [flightNumber]: runTag,
        [iataCode]: "LH100",
        [altitude]: 0,
        [isOnGround]: false,
        [flightDate]: "2026-02-28",
      },
    },
    {
      entityTypeId: systemEntityTypes.flight.entityTypeId,
      properties: {
        [flightNumber]: runTag,
        [iataCode]: "LH200",
        [altitude]: 9500,
        [isOnGround]: true,
        [flightDate]: "2026-03-01",
        [flightStatus]: "Active",
      },
    },
  ],
  runs: [
    {
      flow: readFlow,
      inputs: ({ runTag }) => ({
        query: { kind: "EntityQuery", value: taggedFlights(runTag) },
        textProperty: {
          kind: "EntityProperty",
          value: { kind: "entityProperty", propertyTypeBaseUrl: iataCode },
        },
      }),
      expect: {
        outputs: {
          iataCode: "LH100",
          altitude: 0,
          isOnGround: false,
          flightDate: "2026-02-28",
        },
        steps: {
          found: {},
          byAltitude: {},
          lowest: {},
          readText: { outputs: { value: "LH100" } },
          readNumber: { outputs: { value: 0 } },
          readBoolean: { outputs: { value: false } },
          readDate: { outputs: { value: "2026-02-28" } },
          readMissing: { absentOutputs: ["value"] },
          whenStatusPresent: { status: "SKIPPED" },
          "readStatus~0": { absentOutputs: ["value"] },
          "readStatus~1": { outputs: { value: "Active" } },
          "wrapStatus~0": { status: "SKIPPED" },
          "wrapStatus~1": { outputs: { items: ["Active"] } },
          "keepFlight~0": {},
          "keepFlight~1": {},
        },
      },
    },
    {
      flow: mismatchFlow,
      inputs: ({ runTag }) => ({
        query: { kind: "EntityQuery", value: taggedFlights(runTag) },
      }),
      expect: {
        status: "FAILED",
        steps: {
          found: {},
          first: {},
          readWrongKind: { status: "FAILED" },
          afterWrongKind: { status: "NOT RUN" },
        },
      },
    },
  ],
});
