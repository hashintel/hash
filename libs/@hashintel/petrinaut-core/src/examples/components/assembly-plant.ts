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

const stationId = "component__station";
const stationIn = "place__station__in";
const stationOut = "place__station__out";
const cellId = "component__cell";

/**
 * Assembly Plant: a net whose component is itself made of components.
 *
 * A Station takes a part in, works on it, and hands it on. A Cell is two
 * stations with a bench between them: a component that holds two instances of
 * Station and fuses them with its own places, its In and Out ports and the
 * Bench. The plant runs two cells side by side, both taking from Raw and
 * both filling Finished.
 *
 * Open Cell from the Nets panel to see the fusions inside it. Cut works at
 * one and a half times the pace of Weld, set on the two instances inside the
 * cell, so cut parts pile up on the bench: the weld is each cell's
 * bottleneck.
 */
export const assemblyPlant: { title: string; petriNetDefinition: SDCPN } = {
  title: "Assembly Plant",
  petriNetDefinition: {
    description:
      "Two assembly cells work side by side from one stock of raw parts. A cell is a component made of two stations and a bench, and a station is a component too: a net of components inside components.",
    places: [
      place(
        "place__raw",
        "Raw",
        "Raw parts waiting for a cell. Both cells take from it.",
        [-34, 0],
        { showAsInitialState: true },
      ),
      place(
        "place__finished",
        "Finished",
        "Finished parts, from either cell.",
        [34, 0],
      ),
    ],
    transitions: [
      step({
        id: "transition__deliver",
        name: "Deliver",
        description: "A source: one raw part is delivered at delivery_rate.",
        to: ["place__raw"],
        rate: "parameters.delivery_rate",
        cell: [-50, 0],
      }),
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      rate("param__delivery_rate", "Delivery Rate", "delivery_rate", 1.2),
    ],
    components: [
      component(
        stationId,
        "Station",
        "Takes a part in, works on it, and hands it on. One part at a time.",
        {
          places: [
            port(
              stationIn,
              "In",
              "in",
              "Parts waiting at the station.",
              [-22, 0],
            ),
            place(
              "place__station__working",
              "Working",
              "The part on the station.",
              [0, 0],
            ),
            port(
              stationOut,
              "Out",
              "out",
              "Parts the station is done with.",
              [22, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__station__start",
              name: "Start",
              description: "Puts a part on the station once it is free.",
              from: [stationIn],
              unless: ["place__station__working"],
              to: ["place__station__working"],
              rate: "5",
              cell: [-11, 0],
            }),
            step({
              id: "transition__station__finish",
              name: "Finish",
              description: "The work on the part ends, at the station's pace.",
              from: ["place__station__working"],
              to: [stationOut],
              rate: "parameters.pace",
              cell: [11, 0],
            }),
          ],
          parameters: [rate("param__station__pace", "Pace", "pace", 1)],
        },
      ),
      component(
        cellId,
        "Cell",
        "Two stations and the bench between them. Parts are cut, wait on the bench, and are welded.",
        {
          places: [
            port(
              "place__cell__in",
              "In",
              "in",
              "Parts entering the cell.",
              [-40, 0],
            ),
            place(
              "place__cell__bench",
              "Bench",
              "Cut parts waiting to be welded.",
              [0, 0],
            ),
            port(
              "place__cell__out",
              "Out",
              "out",
              "Parts leaving the cell.",
              [40, 0],
            ),
          ],
          componentInstances: [
            instance("instance__cell__cut", "Cut", stationId, [-20, 0], {
              parameterValues: { param__station__pace: "1.5" },
            }),
            instance("instance__cell__weld", "Weld", stationId, [20, 0]),
          ],
          fusions: [
            fuse(
              "fusion__cell__in",
              "In",
              placeOf("place__cell__in"),
              portOf("instance__cell__cut", stationIn),
            ),
            fuse(
              "fusion__cell__bench",
              "Bench",
              placeOf("place__cell__bench"),
              portOf("instance__cell__cut", stationOut),
              portOf("instance__cell__weld", stationIn),
            ),
            fuse(
              "fusion__cell__out",
              "Out",
              placeOf("place__cell__out"),
              portOf("instance__cell__weld", stationOut),
            ),
          ],
        },
      ),
    ],
    componentInstances: [
      instance("instance__cell_a", "Cell A", cellId, [0, -9]),
      instance("instance__cell_b", "Cell B", cellId, [0, 9]),
    ],
    fusions: [
      fuse(
        "fusion__raw",
        "Raw",
        placeOf("place__raw"),
        portOf("instance__cell_a", "place__cell__in"),
        portOf("instance__cell_b", "place__cell__in"),
      ),
      fuse(
        "fusion__finished",
        "Finished",
        placeOf("place__finished"),
        portOf("instance__cell_a", "place__cell__out"),
        portOf("instance__cell_b", "place__cell__out"),
      ),
    ],
    scenarios: [
      stock(
        "scenario__morning_delivery",
        "Morning Delivery",
        "Ten raw parts on the floor when the shift starts.",
        { place__raw: 10, place__finished: 0 },
      ),
    ],
    metrics: [
      {
        id: "metric__finished",
        name: "Finished",
        description: "Parts finished so far.",
        code: `return state.places.Finished.count;`,
      },
    ],
  },
};
