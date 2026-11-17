import {
  bind,
  component,
  fuse,
  instance,
  place,
  port,
  portOf,
  rate,
  step,
} from "./kit";

import type { SDCPN } from "../../types/sdcpn";

const stageId = "component__stage";
const stageIn = "place__stage__in";
const stageOut = "place__stage__out";

/**
 * Order Fulfilment: a net made of interfaces alone, where one interface has
 * two implementations and the instances choose between them.
 *
 * Orders come in, are picked, packed and labelled, and leave. Pick, Pack and
 * Label are three instances of one interface, Stage. A Stage is done by hand
 * or by a machine: Manual Stage holds an order while someone works on it,
 * Automated Stage passes it straight through, four times as fast. The
 * document's default is Manual Stage, and Pack chooses Automated Stage for
 * itself, so one net runs both.
 *
 * The root holds no place: every link joins two ports, and carries the knot
 * that stands for the fused place.
 */
export const orderFulfilment: { title: string; petriNetDefinition: SDCPN } = {
  title: "Order Fulfilment",
  petriNetDefinition: {
    description:
      "Orders are taken in, picked, packed, labelled and dispatched. The three middle stages are instances of one interface with two implementations, by hand and by machine: the document's default is by hand, and Pack chooses the machine.",
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [
      component("component__intake", "Intake", "Where orders enter the line.", {
        interface: true,
        places: [
          port("place__intake__out", "Out", "out", "Orders taken in.", [12, 0]),
        ],
        parameters: [
          rate("param__intake__order_rate", "Order Rate", "order_rate", 1.5),
        ],
      }),
      component(
        stageId,
        "Stage",
        "One step of the line: takes an order in, works on it, hands it on.",
        {
          interface: true,
          places: [
            port(
              stageIn,
              "In",
              "in",
              "Orders waiting for this stage.",
              [-12, 0],
            ),
            port(
              stageOut,
              "Out",
              "out",
              "Orders this stage is done with.",
              [12, 0],
            ),
          ],
          parameters: [rate("param__stage__pace", "Pace", "pace", 1)],
        },
      ),
      component(
        "component__dispatch",
        "Dispatch",
        "Where orders leave the line.",
        {
          interface: true,
          places: [
            port(
              "place__dispatch__in",
              "In",
              "in",
              "Orders ready to leave.",
              [-12, 0],
            ),
          ],
        },
      ),
      component(
        "component__web_shop",
        "Web Shop",
        "An intake that takes orders as customers place them.",
        {
          implements: ["component__intake"],
          places: [
            port(
              "place__web_shop__out",
              "Out",
              "out",
              "Orders placed.",
              [12, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__web_shop__order",
              name: "Order",
              description: "A source: one order arrives at order_rate.",
              to: ["place__web_shop__out"],
              rate: "parameters.order_rate",
              cell: [-4, 0],
            }),
          ],
          parameters: [
            rate(
              "param__web_shop__order_rate",
              "Order Rate",
              "order_rate",
              1.5,
            ),
          ],
        },
      ),
      component(
        "component__manual_stage",
        "Manual Stage",
        "A stage done by hand: an order is taken up, worked on, and put down.",
        {
          implements: [stageId],
          places: [
            port(
              "place__manual_stage__in",
              "In",
              "in",
              "Orders waiting to be taken up.",
              [-22, 0],
            ),
            place(
              "place__manual_stage__in_hand",
              "InHand",
              "Orders someone is working on.",
              [0, 0],
            ),
            port(
              "place__manual_stage__out",
              "Out",
              "out",
              "Orders put down, done.",
              [22, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__manual_stage__take_up",
              name: "TakeUp",
              description: "Someone takes up an order, at twice the pace.",
              from: ["place__manual_stage__in"],
              to: ["place__manual_stage__in_hand"],
              rate: "2 * parameters.pace",
              cell: [-11, 0],
            }),
            step({
              id: "transition__manual_stage__finish",
              name: "Finish",
              description: "The order in hand is finished, at the pace.",
              from: ["place__manual_stage__in_hand"],
              to: ["place__manual_stage__out"],
              rate: "parameters.pace",
              cell: [11, 0],
            }),
          ],
          parameters: [rate("param__manual_stage__pace", "Pace", "pace", 1)],
        },
      ),
      component(
        "component__automated_stage",
        "Automated Stage",
        "A stage done by a machine: an order passes straight through, four times as fast as by hand.",
        {
          implements: [stageId],
          places: [
            port(
              "place__automated_stage__in",
              "In",
              "in",
              "Orders entering the machine.",
              [-14, 0],
            ),
            port(
              "place__automated_stage__out",
              "Out",
              "out",
              "Orders the machine is done with.",
              [14, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__automated_stage__process",
              name: "Process",
              description:
                "The machine handles one order, at four times the pace.",
              from: ["place__automated_stage__in"],
              to: ["place__automated_stage__out"],
              rate: "4 * parameters.pace",
              cell: [0, 0],
            }),
          ],
          parameters: [rate("param__automated_stage__pace", "Pace", "pace", 1)],
        },
      ),
      component(
        "component__courier",
        "Courier",
        "A dispatch that hands orders to a courier and counts them.",
        {
          implements: ["component__dispatch"],
          places: [
            port(
              "place__courier__in",
              "In",
              "in",
              "Orders waiting for the courier.",
              [-14, 0],
            ),
            place(
              "place__courier__shipped",
              "Shipped",
              "Orders handed over: what the line has shipped so far.",
              [14, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__courier__hand_over",
              name: "HandOver",
              description: "Hands one order to the courier.",
              from: ["place__courier__in"],
              to: ["place__courier__shipped"],
              rate: "3",
              cell: [0, 0],
            }),
          ],
        },
      ),
    ],
    implementations: [
      bind("component__intake", "component__web_shop"),
      bind(stageId, "component__manual_stage"),
      bind("component__dispatch", "component__courier"),
    ],
    componentInstances: [
      instance("instance__intake", "Intake", "component__intake", [-48, 0]),
      instance("instance__pick", "Pick", stageId, [-24, 0]),
      instance("instance__pack", "Pack", stageId, [0, 0], {
        implementation: { id: "component__automated_stage" },
      }),
      instance("instance__label", "Label", stageId, [24, 0], {
        parameterValues: { param__stage__pace: "2" },
      }),
      instance(
        "instance__dispatch",
        "Dispatch",
        "component__dispatch",
        [48, 0],
      ),
    ],
    fusions: [
      fuse(
        "fusion__to_pick",
        "ToPick",
        portOf("instance__intake", "place__intake__out"),
        portOf("instance__pick", stageIn),
      ),
      fuse(
        "fusion__to_pack",
        "ToPack",
        portOf("instance__pick", stageOut),
        portOf("instance__pack", stageIn),
      ),
      fuse(
        "fusion__to_label",
        "ToLabel",
        portOf("instance__pack", stageOut),
        portOf("instance__label", stageIn),
      ),
      fuse(
        "fusion__to_dispatch",
        "ToDispatch",
        portOf("instance__label", stageOut),
        portOf("instance__dispatch", "place__dispatch__in"),
      ),
    ],
  },
};
