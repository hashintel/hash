import { toPetrinautId, type SDCPN } from "@hashintel/petrinaut-core";

/** The ID written for both a place and a transition. */
export const sharedId = "queue";

/**
 * A net in which a place and a transition hold one ID. Petrinaut's actions
 * refuse to build it, but a document stored before they checked IDs keeps
 * every ID it has when it loads, and so does a file that writes them. The
 * Serve transition takes from the place, and the Wait metric is a kind the
 * editor cannot select.
 */
export const sharedIdNet = {
  places: [
    {
      id: toPetrinautId(sharedId),
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: toPetrinautId(sharedId),
      name: "Admit",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
    {
      id: toPetrinautId("serve"),
      name: "Serve",
      inputArcs: [
        {
          endpoint: { kind: "place", placeId: toPetrinautId(sharedId) },
          weight: 1,
          type: "standard",
        },
      ],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  metrics: [{ id: toPetrinautId("wait"), name: "Wait", code: "return 0;" }],
} satisfies SDCPN;

/** The place holding the shared ID, as the net stores it. */
export const sharedIdPlace = {
  kind: "place",
  id: toPetrinautId(sharedId),
} as const;

/** The transition holding the shared ID, as the net stores it. */
export const sharedIdTransition = {
  kind: "transition",
  id: toPetrinautId(sharedId),
} as const;
