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
  stock,
} from "./kit";

import type { SDCPN } from "../../types/sdcpn";

const crewId = "component__repair_crew";
const crewFailed = "place__repair_crew__failed";
const crewRunning = "place__repair_crew__running";

/**
 * Wind Farm Maintenance: a net of its own places and transitions with one
 * instance of an interface, to compare two ways of doing the same job.
 *
 * Each running turbine fails at failure_rate, so the farm's failures grow
 * with the turbines that run. A Repair Crew takes failed turbines and gives
 * them back running. Own Crew repairs one turbine at a time, fast;
 * Contractors work on every failed turbine at once and take three times as
 * long on each. The net is the same either way: Running and Failed are fused
 * with the crew's two ports.
 *
 * Own Crew is the document's default. Change the default implementation of
 * Repair Crew to Contractors and run again: with twenty turbines, one crew
 * falls behind and about fourteen stay running, where the contractors keep
 * about seventeen.
 */
export const windFarmMaintenance: { title: string; petriNetDefinition: SDCPN } =
  {
    title: "Wind Farm Maintenance",
    petriNetDefinition: {
      description:
        "Turbines fail and a repair crew brings them back. The crew is an instance of an interface with two implementations, one crew of the farm's own or a pool of contractors: change the default implementation to compare them on the same net.",
      places: [
        place(
          "place__running",
          "Running",
          "Turbines turning. Fail takes from it, and the crew gives back to it.",
          [22, 0],
          { showAsInitialState: true },
        ),
        place(
          "place__failed",
          "Failed",
          "Turbines stopped, waiting for the crew.",
          [-22, 0],
        ),
      ],
      transitions: [
        step({
          id: "transition__fail",
          name: "Fail",
          description:
            "One running turbine fails. Each fails at failure_rate, so the rate is failure_rate times the turbines running.",
          from: ["place__running"],
          to: ["place__failed"],
          rate: "parameters.failure_rate * input.Running.count",
          cell: [0, -12],
        }),
      ],
      types: [],
      differentialEquations: [],
      parameters: [
        rate("param__failure_rate", "Failure Rate", "failure_rate", 0.05),
      ],
      components: [
        component(
          crewId,
          "Repair Crew",
          "Takes failed turbines and gives them back running.",
          {
            interface: true,
            places: [
              port(crewFailed, "Failed", "in", "Turbines to repair.", [14, 0]),
              port(
                crewRunning,
                "Running",
                "out",
                "Turbines repaired.",
                [-14, 0],
              ),
            ],
            parameters: [
              rate(
                "param__repair_crew__repair_rate",
                "Repair Rate",
                "repair_rate",
                0.9,
              ),
            ],
          },
        ),
        component(
          "component__own_crew",
          "Own Crew",
          "One crew: it repairs one turbine at a time, at the full repair rate.",
          {
            implements: [crewId],
            places: [
              port(
                "place__own_crew__failed",
                "Failed",
                "in",
                "Turbines waiting for the crew.",
                [24, 0],
              ),
              place(
                "place__own_crew__on_site",
                "OnSite",
                "The turbine the crew is working on.",
                [0, 0],
              ),
              port(
                "place__own_crew__running",
                "Running",
                "out",
                "Turbines the crew has repaired.",
                [-24, 0],
              ),
            ],
            transitions: [
              step({
                id: "transition__own_crew__travel",
                name: "Travel",
                description:
                  "The crew goes to a failed turbine once it has left the last one.",
                from: ["place__own_crew__failed"],
                unless: ["place__own_crew__on_site"],
                to: ["place__own_crew__on_site"],
                rate: "3",
                cell: [12, 0],
              }),
              step({
                id: "transition__own_crew__repair",
                name: "Repair",
                description: "The crew repairs the turbine, at repair_rate.",
                from: ["place__own_crew__on_site"],
                to: ["place__own_crew__running"],
                rate: "parameters.repair_rate",
                cell: [-12, 0],
              }),
            ],
            parameters: [
              rate(
                "param__own_crew__repair_rate",
                "Repair Rate",
                "repair_rate",
                0.9,
              ),
            ],
          },
        ),
        component(
          "component__contractors",
          "Contractors",
          "A pool of contractors: someone starts on every failed turbine, and each repair takes three times as long.",
          {
            implements: [crewId],
            places: [
              port(
                "place__contractors__failed",
                "Failed",
                "in",
                "Turbines reported to the contractors.",
                [24, 0],
              ),
              place(
                "place__contractors__assigned",
                "Assigned",
                "Turbines with a contractor on the way or at work.",
                [0, 0],
              ),
              port(
                "place__contractors__running",
                "Running",
                "out",
                "Turbines the contractors have repaired.",
                [-24, 0],
              ),
            ],
            transitions: [
              step({
                id: "transition__contractors__assign",
                name: "Assign",
                description: "A contractor takes on a failed turbine.",
                from: ["place__contractors__failed"],
                to: ["place__contractors__assigned"],
                rate: "3",
                cell: [12, 0],
              }),
              step({
                id: "transition__contractors__repair",
                name: "Repair",
                description:
                  "An assigned turbine is repaired. Each takes three times as long as the crew would, and all are worked on at once.",
                from: ["place__contractors__assigned"],
                to: ["place__contractors__running"],
                rate: "(parameters.repair_rate / 3) * input.Assigned.count",
                cell: [-12, 0],
              }),
            ],
            parameters: [
              rate(
                "param__contractors__repair_rate",
                "Repair Rate",
                "repair_rate",
                0.9,
              ),
            ],
          },
        ),
      ],
      implementations: [bind(crewId, "component__own_crew")],
      componentInstances: [instance("instance__crew", "Crew", crewId, [0, 12])],
      fusions: [
        fuse(
          "fusion__failed",
          "Failed",
          placeOf("place__failed"),
          portOf("instance__crew", crewFailed),
        ),
        fuse(
          "fusion__running",
          "Running",
          placeOf("place__running"),
          portOf("instance__crew", crewRunning),
        ),
      ],
      scenarios: [
        stock(
          "scenario__twenty_turbines",
          "Twenty Turbines",
          "A farm of twenty turbines, all running.",
          { place__running: 20, place__failed: 0 },
        ),
      ],
      metrics: [
        {
          id: "metric__running",
          name: "Running",
          description: "Turbines turning.",
          code: `return state.places.Running.count;`,
        },
        {
          id: "metric__waiting",
          name: "Waiting for the crew",
          description: "Turbines stopped that nobody has started on.",
          code: `return state.places.Failed.count;`,
        },
      ],
    },
  };
