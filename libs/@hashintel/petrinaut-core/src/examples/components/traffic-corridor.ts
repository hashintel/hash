import {
  component,
  fuse,
  instance,
  place,
  placeOf,
  port,
  portOf,
  rate,
  step,
  stock,
} from "./kit";

import type { SDCPN } from "../../types/sdcpn";

const intersectionId = "component__intersection";
const approach = "place__intersection__approach";
const exit = "place__intersection__exit";

/**
 * Traffic Corridor: a net that chains three instances of a component with a
 * state of its own.
 *
 * An Intersection lets cars cross from Approach to Exit while its light is
 * green. The light is inside the component: PowerUp turns it green once,
 * then ToRed and ToGreen take turns. Cross reads Green without taking it, so
 * the light stays on while cars cross.
 *
 * The corridor is three intersections in a row with a stretch of road
 * between each pair. A stretch is a place of the net fused with the exit of
 * one intersection and the approach of the next: three members, meeting at
 * the place. Each instance sets its own green_share, the part of the cycle
 * its light is green, so the middle one is the bottleneck.
 */
export const trafficCorridor: { title: string; petriNetDefinition: SDCPN } = {
  title: "Traffic Corridor",
  petriNetDefinition: {
    description:
      "Cars drive down a corridor of three intersections. Each intersection is an instance of one component with a traffic light inside, and each sets how long its light stays green.",
    places: [
      place(
        "place__upstream",
        "Upstream",
        "Cars queuing for the first intersection.",
        [-52, 0],
        { showAsInitialState: true },
      ),
      place(
        "place__first_stretch",
        "FirstStretch",
        "Cars between the first and the second intersection.",
        [-17, 0],
      ),
      place(
        "place__second_stretch",
        "SecondStretch",
        "Cars between the second and the third intersection.",
        [17, 0],
      ),
      place(
        "place__downstream",
        "Through",
        "Cars that made it through the corridor.",
        [52, 0],
      ),
    ],
    transitions: [
      step({
        id: "transition__arrive",
        name: "Arrive",
        description: "A source: one car joins the queue at arrival_rate.",
        to: ["place__upstream"],
        rate: "parameters.arrival_rate",
        cell: [-66, 0],
      }),
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      rate("param__arrival_rate", "Arrival Rate", "arrival_rate", 1),
    ],
    components: [
      component(
        intersectionId,
        "Intersection",
        "Lets cars cross while its light is green. The light switches by itself.",
        {
          places: [
            port(
              approach,
              "Approach",
              "in",
              "Cars waiting at the light.",
              [-20, -10],
            ),
            port(exit, "Exit", "out", "Cars that have crossed.", [20, -10]),
            place(
              "place__intersection__green",
              "Green",
              "Holds one token while the light is green.",
              [-16, 12],
            ),
            place(
              "place__intersection__red",
              "Red",
              "Holds one token while the light is red.",
              [16, 12],
            ),
          ],
          transitions: [
            step({
              id: "transition__intersection__cross",
              name: "Cross",
              description:
                "One car crosses. It needs the light green and leaves it green.",
              from: [approach],
              reads: ["place__intersection__green"],
              to: [exit],
              rate: "parameters.flow_rate",
              cell: [0, -10],
            }),
            step({
              id: "transition__intersection__power_up",
              name: "PowerUp",
              description:
                "Turns the light on, green, when it shows neither colour: it fires once.",
              unless: [
                "place__intersection__green",
                "place__intersection__red",
              ],
              to: ["place__intersection__green"],
              rate: "10",
              cell: [-34, 12],
            }),
            step({
              id: "transition__intersection__to_red",
              name: "ToRed",
              description:
                "Green ends. The larger green_share is, the longer green lasts.",
              from: ["place__intersection__green"],
              to: ["place__intersection__red"],
              rate: "0.5 / parameters.green_share",
              cell: [0, 4],
            }),
            step({
              id: "transition__intersection__to_green",
              name: "ToGreen",
              description:
                "Red ends. The larger green_share is, the shorter red lasts.",
              from: ["place__intersection__red"],
              to: ["place__intersection__green"],
              rate: "0.5 / (1 - parameters.green_share)",
              cell: [0, 20],
            }),
          ],
          parameters: [
            rate("param__intersection__flow_rate", "Flow Rate", "flow_rate", 3),
            rate(
              "param__intersection__green_share",
              "Green Share",
              "green_share",
              0.5,
            ),
          ],
        },
      ),
    ],
    componentInstances: [
      instance("instance__first", "First Street", intersectionId, [-34, 0], {
        parameterValues: { param__intersection__green_share: "0.6" },
      }),
      instance("instance__main", "Main Street", intersectionId, [0, 0], {
        description:
          "The cross street is busy: this light is green a third of the time.",
        parameterValues: { param__intersection__green_share: "0.33" },
      }),
      instance("instance__third", "Third Street", intersectionId, [34, 0], {
        parameterValues: { param__intersection__green_share: "0.6" },
      }),
    ],
    fusions: [
      fuse(
        "fusion__upstream",
        "Upstream",
        placeOf("place__upstream"),
        portOf("instance__first", approach),
      ),
      fuse(
        "fusion__first_stretch",
        "FirstStretch",
        placeOf("place__first_stretch"),
        portOf("instance__first", exit),
        portOf("instance__main", approach),
      ),
      fuse(
        "fusion__second_stretch",
        "SecondStretch",
        placeOf("place__second_stretch"),
        portOf("instance__main", exit),
        portOf("instance__third", approach),
      ),
      fuse(
        "fusion__downstream",
        "Through",
        placeOf("place__downstream"),
        portOf("instance__third", exit),
      ),
    ],
    scenarios: [
      stock(
        "scenario__rush_hour",
        "Rush Hour",
        "Twenty cars already queuing upstream when the lights come on.",
        {
          place__upstream: 20,
          place__first_stretch: 0,
          place__second_stretch: 0,
          place__downstream: 0,
        },
      ),
    ],
    metrics: [
      {
        id: "metric__on_the_corridor",
        name: "On the corridor",
        description: "Cars between the first light and the last.",
        code: `return state.places.FirstStretch.count + state.places.SecondStretch.count;`,
      },
      {
        id: "metric__through",
        name: "Through",
        description: "Cars that left the corridor.",
        code: `return state.places.Through.count;`,
      },
    ],
  },
};
