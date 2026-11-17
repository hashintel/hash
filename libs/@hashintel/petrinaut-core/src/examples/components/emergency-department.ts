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

const bayId = "component__treatment_bay";
const bays = ["instance__bay_1", "instance__bay_2", "instance__resus"];

/**
 * Emergency Department: a net that uses one component three times, with a
 * resource the three share.
 *
 * Patients arrive in Waiting. A Treatment Bay admits a patient when a doctor
 * is free, treats them, and gives the doctor back. The department has three
 * bays, three instances of one component, all fused with the same three places
 * of the net: Waiting, Doctors and Discharged. Each of those fusions joins a
 * place with three ports, so its lines meet at the place.
 *
 * Doctors is the bay's two-way port: a bay takes from it and puts back into
 * it. With two doctors and three bays, one bay always waits, and the queue
 * depends on arrival_rate against the bays' treat_rate. Resus treats at half
 * the rate of the other two, set on the instance.
 */
export const emergencyDepartment: { title: string; petriNetDefinition: SDCPN } =
  {
    title: "Emergency Department",
    petriNetDefinition: {
      description:
        "Patients wait, are treated in one of three bays, and are discharged. The bays are three instances of one component and share a pool of doctors, which each bay takes from and gives back to.",
      places: [
        place(
          "place__waiting",
          "Waiting",
          "Patients waiting for a bay. Arrive fills it, and each bay admits from it.",
          [-34, 0],
          { showAsInitialState: true },
        ),
        place(
          "place__doctors",
          "Doctors",
          "Doctors free to take a patient. A bay takes one to admit a patient and gives it back when the treatment ends.",
          [-30, 22],
          { showAsInitialState: true },
        ),
        place(
          "place__discharged",
          "Discharged",
          "Patients treated and sent home: the department's throughput.",
          [34, 0],
        ),
      ],
      transitions: [
        step({
          id: "transition__arrive",
          name: "Arrive",
          description: "A source: one patient walks in at arrival_rate.",
          to: ["place__waiting"],
          rate: "parameters.arrival_rate",
          cell: [-50, 0],
        }),
      ],
      types: [],
      differentialEquations: [],
      parameters: [
        rate("param__arrival_rate", "Arrival Rate", "arrival_rate", 0.8),
      ],
      components: [
        component(
          bayId,
          "Treatment Bay",
          "Admits a patient when a doctor is free, treats them, and frees the doctor.",
          {
            places: [
              port(
                "place__bay__patients",
                "Patients",
                "in",
                "Patients this bay can admit.",
                [-24, -6],
              ),
              port(
                "place__bay__doctors",
                "Doctors",
                "inout",
                "The doctors this bay draws on and gives back to.",
                [0, 12],
              ),
              place(
                "place__bay__in_treatment",
                "InTreatment",
                "The patient in the bay, with their doctor.",
                [0, -6],
              ),
              port(
                "place__bay__discharged",
                "Discharged",
                "out",
                "Patients this bay has treated.",
                [24, -6],
              ),
            ],
            transitions: [
              step({
                id: "transition__bay__admit",
                name: "Admit",
                description:
                  "Takes a patient and a doctor into the bay. Waits while the bay is occupied.",
                from: ["place__bay__patients", "place__bay__doctors"],
                unless: ["place__bay__in_treatment"],
                to: ["place__bay__in_treatment"],
                rate: "4",
                cell: [-12, -6],
              }),
              step({
                id: "transition__bay__treat",
                name: "Treat",
                description:
                  "The treatment ends at treat_rate: the patient is discharged and the doctor is free again.",
                from: ["place__bay__in_treatment"],
                to: ["place__bay__discharged", "place__bay__doctors"],
                rate: "parameters.treat_rate",
                cell: [12, -6],
              }),
            ],
            parameters: [
              rate("param__bay__treat_rate", "Treat Rate", "treat_rate", 0.5),
            ],
          },
        ),
      ],
      componentInstances: [
        instance("instance__bay_1", "Bay 1", bayId, [0, -14]),
        instance("instance__bay_2", "Bay 2", bayId, [0, 0]),
        instance("instance__resus", "Resus", bayId, [0, 14], {
          description:
            "The resuscitation bay: its patients take twice as long.",
          parameterValues: { param__bay__treat_rate: "0.25" },
        }),
      ],
      fusions: [
        fuse(
          "fusion__waiting",
          "Waiting",
          placeOf("place__waiting"),
          ...bays.map((bay) => portOf(bay, "place__bay__patients")),
        ),
        fuse(
          "fusion__doctors",
          "Doctors",
          placeOf("place__doctors"),
          ...bays.map((bay) => portOf(bay, "place__bay__doctors")),
        ),
        fuse(
          "fusion__discharged",
          "Discharged",
          placeOf("place__discharged"),
          ...bays.map((bay) => portOf(bay, "place__bay__discharged")),
        ),
      ],
      scenarios: [
        stock(
          "scenario__evening_shift",
          "Evening Shift",
          "Eight patients already waiting, and two doctors for the three bays.",
          { place__waiting: 8, place__doctors: 2, place__discharged: 0 },
        ),
        stock(
          "scenario__full_staff",
          "Full Staff",
          "The same eight patients with a doctor for every bay.",
          { place__waiting: 8, place__doctors: 3, place__discharged: 0 },
        ),
      ],
      metrics: [
        {
          id: "metric__waiting",
          name: "Waiting",
          description: "Patients waiting for a bay.",
          code: `return state.places.Waiting.count;`,
        },
        {
          id: "metric__discharged",
          name: "Discharged",
          description: "Patients treated so far.",
          code: `return state.places.Discharged.count;`,
        },
      ],
    },
  };
