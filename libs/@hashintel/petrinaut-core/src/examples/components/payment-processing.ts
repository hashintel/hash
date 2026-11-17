import {
  bind,
  component,
  fuse,
  instance,
  place,
  placeOf,
  port,
  portOf,
  rate,
  step,
} from "./kit";

import type { SDCPN } from "../../types/sdcpn";

const gatewayId = "component__gateway";
const requests = "place__gateway__requests";
const approved = "place__gateway__approved";
const declined = "place__gateway__declined";

/**
 * Payment Processing: a net of its own places and transitions that uses one
 * interface twice, with a different implementation behind each instance.
 *
 * Checkout creates payment requests. A Gateway approves or declines each.
 * The net tries the Primary gateway first and sends what it declines to the
 * Fallback: both are instances of the interface Gateway. Card Network is
 * fast and declines one request in five; Bank Transfer holds a request for a
 * while and almost always settles it. Card Network is the document's
 * default, and Fallback chooses Bank Transfer for itself.
 *
 * Paid is fused with the Approved port of both gateways, and Retry with the
 * Declined port of one and the Requests port of the other: the net is wired
 * against the interface, and either implementation can stand behind either
 * instance.
 */
export const paymentProcessing: { title: string; petriNetDefinition: SDCPN } = {
  title: "Payment Processing",
  petriNetDefinition: {
    description:
      "Payment requests go to a primary gateway, and what it declines goes to a fallback. Both are instances of one interface: a card network runs behind the first and a bank transfer behind the second.",
    places: [
      place(
        "place__requests",
        "Requests",
        "Payment requests waiting for the primary gateway.",
        [-40, 0],
        { showAsInitialState: true },
      ),
      place(
        "place__retry",
        "Retry",
        "Requests the primary gateway declined, waiting for the fallback.",
        [0, 14],
      ),
      place("place__paid", "Paid", "Payments that went through.", [40, -8]),
      place(
        "place__failed",
        "Failed",
        "Requests both gateways declined.",
        [40, 20],
      ),
    ],
    transitions: [
      step({
        id: "transition__checkout",
        name: "Checkout",
        description: "A source: one payment request is made at checkout_rate.",
        to: ["place__requests"],
        rate: "parameters.checkout_rate",
        cell: [-56, 0],
      }),
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      rate("param__checkout_rate", "Checkout Rate", "checkout_rate", 2),
    ],
    components: [
      component(
        gatewayId,
        "Gateway",
        "Takes payment requests and approves or declines each.",
        {
          interface: true,
          places: [
            port(requests, "Requests", "in", "Requests to decide.", [-14, 0]),
            port(approved, "Approved", "out", "Requests approved.", [14, -6]),
            port(declined, "Declined", "out", "Requests declined.", [14, 6]),
          ],
        },
      ),
      component(
        "component__card_network",
        "Card Network",
        "Decides at once: four requests in five are approved.",
        {
          implements: [gatewayId],
          places: [
            port(
              "place__card_network__requests",
              "Requests",
              "in",
              "Requests sent to the card network.",
              [-16, 0],
            ),
            port(
              "place__card_network__approved",
              "Approved",
              "out",
              "Requests the network authorised.",
              [16, -7],
            ),
            port(
              "place__card_network__declined",
              "Declined",
              "out",
              "Requests the network refused.",
              [16, 7],
            ),
          ],
          transitions: [
            step({
              id: "transition__card_network__authorise",
              name: "Authorise",
              description:
                "Approves a request, at approval of the network's speed.",
              from: ["place__card_network__requests"],
              to: ["place__card_network__approved"],
              rate: "parameters.speed * parameters.approval",
              cell: [0, -7],
            }),
            step({
              id: "transition__card_network__refuse",
              name: "Refuse",
              description:
                "Declines a request, with what approval leaves of the speed.",
              from: ["place__card_network__requests"],
              to: ["place__card_network__declined"],
              rate: "parameters.speed * (1 - parameters.approval)",
              cell: [0, 7],
            }),
          ],
          parameters: [
            rate("param__card_network__speed", "Speed", "speed", 6),
            rate("param__card_network__approval", "Approval", "approval", 0.8),
          ],
        },
      ),
      component(
        "component__bank_transfer",
        "Bank Transfer",
        "Holds a request while the bank settles it. Slow, and it almost never declines.",
        {
          implements: [gatewayId],
          places: [
            port(
              "place__bank_transfer__requests",
              "Requests",
              "in",
              "Requests sent to the bank.",
              [-28, 0],
            ),
            place(
              "place__bank_transfer__pending",
              "Pending",
              "Transfers the bank has not settled yet.",
              [0, 0],
            ),
            port(
              "place__bank_transfer__approved",
              "Approved",
              "out",
              "Transfers that settled.",
              [28, -7],
            ),
            port(
              "place__bank_transfer__declined",
              "Declined",
              "out",
              "Transfers the bank sent back.",
              [28, 7],
            ),
          ],
          transitions: [
            step({
              id: "transition__bank_transfer__submit",
              name: "Submit",
              description: "Sends a request to the bank.",
              from: ["place__bank_transfer__requests"],
              to: ["place__bank_transfer__pending"],
              rate: "4",
              cell: [-14, 0],
            }),
            step({
              id: "transition__bank_transfer__settle",
              name: "Settle",
              description:
                "The bank settles a pending transfer, at settle_rate.",
              from: ["place__bank_transfer__pending"],
              to: ["place__bank_transfer__approved"],
              rate: "parameters.settle_rate",
              cell: [14, -7],
            }),
            step({
              id: "transition__bank_transfer__bounce",
              name: "Bounce",
              description: "The bank sends a pending transfer back, rarely.",
              from: ["place__bank_transfer__pending"],
              to: ["place__bank_transfer__declined"],
              rate: "0.05 * parameters.settle_rate",
              cell: [14, 7],
            }),
          ],
          parameters: [
            rate(
              "param__bank_transfer__settle_rate",
              "Settle Rate",
              "settle_rate",
              0.4,
            ),
          ],
        },
      ),
    ],
    implementations: [bind(gatewayId, "component__card_network")],
    componentInstances: [
      instance("instance__primary", "Primary", gatewayId, [-20, 0]),
      instance("instance__fallback", "Fallback", gatewayId, [20, 14], {
        description: "Takes what the primary gateway declined.",
        implementation: { id: "component__bank_transfer" },
      }),
    ],
    fusions: [
      fuse(
        "fusion__requests",
        "Requests",
        placeOf("place__requests"),
        portOf("instance__primary", requests),
      ),
      fuse(
        "fusion__paid",
        "Paid",
        placeOf("place__paid"),
        portOf("instance__primary", approved),
        portOf("instance__fallback", approved),
      ),
      fuse(
        "fusion__retry",
        "Retry",
        placeOf("place__retry"),
        portOf("instance__primary", declined),
        portOf("instance__fallback", requests),
      ),
      fuse(
        "fusion__failed",
        "Failed",
        placeOf("place__failed"),
        portOf("instance__fallback", declined),
      ),
    ],
    metrics: [
      {
        id: "metric__paid",
        name: "Paid",
        description: "Payments that went through, by either gateway.",
        code: `return state.places.Paid.count;`,
      },
      {
        id: "metric__failed",
        name: "Failed",
        description: "Requests both gateways declined.",
        code: `return state.places.Failed.count;`,
      },
    ],
  },
};
