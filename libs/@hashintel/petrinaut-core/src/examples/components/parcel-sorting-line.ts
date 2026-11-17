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

/**
 * Parcel Sorting Line: a net made of interfaces alone. Its root holds no
 * place and no transition: six instances of four interfaces, wired port to
 * port.
 *
 * A Feeder puts parcels on the line, a Scale weighs each, a Sorter sends it
 * down a light or a heavy lane, and a Dock loads each lane. Two feeders and
 * the scale share one belt: three ports fused with no place of the net, so
 * they meet at a junction. Each interface has one implementation, bound as
 * the document's default, so the line runs as shipped; swap an
 * implementation and the wiring stays.
 *
 * Feeder B runs at half the rate of Feeder A, set on the instance.
 */
export const parcelSortingLine: { title: string; petriNetDefinition: SDCPN } = {
  title: "Parcel Sorting Line",
  petriNetDefinition: {
    description:
      "A sorting line composed of interfaces alone: two feeders, a scale, a sorter and two docks, wired port to port with no place or transition of its own. Each interface has one implementation, bound as the document's default.",
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [
      component(
        "component__feeder",
        "Feeder",
        "Puts parcels on the line through Out.",
        {
          interface: true,
          places: [
            port(
              "place__feeder__out",
              "Out",
              "out",
              "Parcels leaving the feeder.",
              [12, 0],
            ),
          ],
          parameters: [
            rate("param__feeder__feed_rate", "Feed Rate", "feed_rate", 1),
          ],
        },
      ),
      component(
        "component__scale",
        "Scale",
        "Weighs each parcel that comes in, and passes it on.",
        {
          interface: true,
          places: [
            port("place__scale__in", "In", "in", "Parcels to weigh.", [-12, 0]),
            port(
              "place__scale__out",
              "Out",
              "out",
              "Weighed parcels.",
              [12, 0],
            ),
          ],
          parameters: [
            rate("param__scale__weigh_rate", "Weigh Rate", "weigh_rate", 3),
          ],
        },
      ),
      component(
        "component__sorter",
        "Sorter",
        "Sends each parcel down the light lane or the heavy lane.",
        {
          interface: true,
          places: [
            port("place__sorter__in", "In", "in", "Parcels to sort.", [-12, 0]),
            port(
              "place__sorter__light",
              "Light",
              "out",
              "Parcels sent down the light lane.",
              [12, -5],
            ),
            port(
              "place__sorter__heavy",
              "Heavy",
              "out",
              "Parcels sent down the heavy lane.",
              [12, 5],
            ),
          ],
          parameters: [
            rate("param__sorter__sort_rate", "Sort Rate", "sort_rate", 3),
            rate(
              "param__sorter__heavy_share",
              "Heavy Share",
              "heavy_share",
              0.3,
            ),
          ],
        },
      ),
      component("component__dock", "Dock", "Loads the parcels of one lane.", {
        interface: true,
        places: [
          port("place__dock__in", "In", "in", "Parcels to load.", [-12, 0]),
        ],
        parameters: [
          rate("param__dock__load_rate", "Load Rate", "load_rate", 2),
        ],
      }),
      component(
        "component__belt_feeder",
        "Belt Feeder",
        "A feeder that releases parcels one by one, at its feed rate.",
        {
          implements: ["component__feeder"],
          places: [
            port(
              "place__belt_feeder__out",
              "Out",
              "out",
              "Parcels released onto the line.",
              [12, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__belt_feeder__release",
              name: "Release",
              description:
                "A source: releases one parcel onto the line at feed_rate.",
              to: ["place__belt_feeder__out"],
              rate: "parameters.feed_rate",
              cell: [-4, 0],
            }),
          ],
          parameters: [
            rate("param__belt_feeder__feed_rate", "Feed Rate", "feed_rate", 1),
          ],
        },
      ),
      component(
        "component__inline_scale",
        "Inline Scale",
        "A scale the belt runs over: a parcel is weighed while it moves.",
        {
          implements: ["component__scale"],
          places: [
            port(
              "place__inline_scale__in",
              "In",
              "in",
              "Parcels reaching the scale.",
              [-14, 0],
            ),
            port(
              "place__inline_scale__out",
              "Out",
              "out",
              "Parcels leaving the scale.",
              [14, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__inline_scale__weigh",
              name: "Weigh",
              description: "Weighs one parcel and passes it on at weigh_rate.",
              from: ["place__inline_scale__in"],
              to: ["place__inline_scale__out"],
              rate: "parameters.weigh_rate",
              cell: [0, 0],
            }),
          ],
          parameters: [
            rate(
              "param__inline_scale__weigh_rate",
              "Weigh Rate",
              "weigh_rate",
              3,
            ),
          ],
        },
      ),
      component(
        "component__diverter",
        "Diverter",
        "A sorter with one arm: it lets a parcel through to the light lane or pushes it onto the heavy one.",
        {
          implements: ["component__sorter"],
          places: [
            port(
              "place__diverter__in",
              "In",
              "in",
              "Parcels reaching the arm.",
              [-14, 0],
            ),
            port(
              "place__diverter__light",
              "Light",
              "out",
              "Parcels let through.",
              [14, -6],
            ),
            port(
              "place__diverter__heavy",
              "Heavy",
              "out",
              "Parcels pushed aside.",
              [14, 6],
            ),
          ],
          transitions: [
            step({
              id: "transition__diverter__pass",
              name: "Pass",
              description:
                "Lets a parcel through to the light lane. Its share of sort_rate is what heavy_share leaves.",
              from: ["place__diverter__in"],
              to: ["place__diverter__light"],
              rate: "parameters.sort_rate * (1 - parameters.heavy_share)",
              cell: [0, -6],
            }),
            step({
              id: "transition__diverter__divert",
              name: "Divert",
              description:
                "Pushes a parcel onto the heavy lane, at heavy_share of sort_rate.",
              from: ["place__diverter__in"],
              to: ["place__diverter__heavy"],
              rate: "parameters.sort_rate * parameters.heavy_share",
              cell: [0, 6],
            }),
          ],
          parameters: [
            rate("param__diverter__sort_rate", "Sort Rate", "sort_rate", 3),
            rate(
              "param__diverter__heavy_share",
              "Heavy Share",
              "heavy_share",
              0.3,
            ),
          ],
        },
      ),
      component(
        "component__loading_dock",
        "Loading Dock",
        "A dock that loads parcels onto a trailer and counts them.",
        {
          implements: ["component__dock"],
          places: [
            port(
              "place__loading_dock__in",
              "In",
              "in",
              "Parcels waiting at the dock.",
              [-14, 0],
            ),
            place(
              "place__loading_dock__loaded",
              "Loaded",
              "Parcels on the trailer: what the dock has loaded so far.",
              [14, 0],
            ),
          ],
          transitions: [
            step({
              id: "transition__loading_dock__load",
              name: "Load",
              description: "Loads one parcel onto the trailer at load_rate.",
              from: ["place__loading_dock__in"],
              to: ["place__loading_dock__loaded"],
              rate: "parameters.load_rate",
              cell: [0, 0],
            }),
          ],
          parameters: [
            rate("param__loading_dock__load_rate", "Load Rate", "load_rate", 2),
          ],
        },
      ),
    ],
    implementations: [
      bind("component__feeder", "component__belt_feeder"),
      bind("component__scale", "component__inline_scale"),
      bind("component__sorter", "component__diverter"),
      bind("component__dock", "component__loading_dock"),
    ],
    componentInstances: [
      instance(
        "instance__feeder_a",
        "Feeder A",
        "component__feeder",
        [-40, -8],
      ),
      instance(
        "instance__feeder_b",
        "Feeder B",
        "component__feeder",
        [-40, 8],
        {
          parameterValues: { param__feeder__feed_rate: "0.5" },
        },
      ),
      instance("instance__scale", "Scale", "component__scale", [-8, 0]),
      instance("instance__sorter", "Sorter", "component__sorter", [16, 0]),
      instance(
        "instance__light_dock",
        "Light Dock",
        "component__dock",
        [42, -9],
      ),
      instance(
        "instance__heavy_dock",
        "Heavy Dock",
        "component__dock",
        [42, 9],
      ),
    ],
    fusions: [
      {
        ...fuse(
          "fusion__belt",
          "Belt",
          portOf("instance__feeder_a", "place__feeder__out"),
          portOf("instance__feeder_b", "place__feeder__out"),
          portOf("instance__scale", "place__scale__in"),
        ),
        description:
          "Both feeders put their parcels on the belt the scale takes from.",
      },
      fuse(
        "fusion__weighed",
        "Weighed",
        portOf("instance__scale", "place__scale__out"),
        portOf("instance__sorter", "place__sorter__in"),
      ),
      fuse(
        "fusion__light_lane",
        "LightLane",
        portOf("instance__sorter", "place__sorter__light"),
        portOf("instance__light_dock", "place__dock__in"),
      ),
      fuse(
        "fusion__heavy_lane",
        "HeavyLane",
        portOf("instance__sorter", "place__sorter__heavy"),
        portOf("instance__heavy_dock", "place__dock__in"),
      ),
    ],
  },
};
