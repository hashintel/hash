import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * Manufacturing line where machines produce goods, accumulate damage, break
 * down, and are repaired by travelling technicians.
 *
 * Demonstrates three typed places (Machine, MachineProducingProduct, and
 * Technician) with continuous dynamics: production progress advances, damage
 * is repaired, and technicians travel toward the site. Production is a race
 * between a predicate "ProductionSuccess" (fires once `transformation_progress
 * >= 1`) and a stochastic "MachineFail" whose rate is `machine_damage_ratio **
 * 100`, so failure becomes overwhelmingly likely only as damage approaches 1.
 * The `default_production` scenario seeds configurable raw material, machine
 * count, and initial machine damage.
 *
 * See `docs/examples.md` (Production with Machine Failure) for the walkthrough.
 */
export const productionMachines: { title: string; petriNetDefinition: SDCPN } =
  {
    title: "Production With Machine Failure",
    petriNetDefinition: {
      description:
        "Manufacturing line where machines turn raw material into products, accumulate damage as they run, break down, and are repaired by travelling technicians. Production is a race between finishing a batch and a damage-driven failure hazard.",
      places: [
        {
          id: "RawMaterial",
          description:
            "Stock of unprocessed material; each production run consumes one unit.",
          colorId: null,
          dynamicsEnabled: false,
          showAsInitialState: true,
          x: -11 * GRID_SIZE,
          y: -27 * GRID_SIZE,
        },
        {
          id: "AvailableMachines",
          description:
            "Idle machines ready to start a production run, each carrying the damage it has accumulated so far.",
          colorId: "Machine",
          dynamicsEnabled: false,
          showAsInitialState: true,
          x: -10 * GRID_SIZE,
          y: 5 * GRID_SIZE,
        },
        {
          id: "MachinesProducing",
          description:
            "Machines working on a batch. The Production Dynamics advance their transformation progress while adding wear, so a long run raises the failure hazard.",
          colorId: "MachineProducingProduct",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "ProductionDynamics" }],
          x: 25 * GRID_SIZE,
          y: -15 * GRID_SIZE,
        },
        {
          id: "BadProduct",
          description:
            "Defective output: one token per batch ruined by a machine failure mid-run.",
          colorId: null,
          dynamicsEnabled: false,
          x: 74 * GRID_SIZE,
          y: -7 * GRID_SIZE,
        },
        {
          id: "GoodProduct",
          description:
            "Finished output: one token per batch completed without a failure.",
          colorId: null,
          dynamicsEnabled: false,
          x: 74 * GRID_SIZE,
          y: -15 * GRID_SIZE,
        },
        {
          id: "BrokenMachines",
          description:
            "Machines that failed mid-run and are waiting for a technician to be dispatched.",
          colorId: "Machine",
          dynamicsEnabled: false,
          x: 74 * GRID_SIZE,
          y: 6 * GRID_SIZE,
        },
        {
          id: "MachinesBeingRepaired",
          description:
            "Machines paired with a technician. The Reparation Dynamics drive their damage ratio down to zero.",
          colorId: "Machine",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "ReparationDynamics" }],
          x: -39 * GRID_SIZE,
          y: 27 * GRID_SIZE,
        },
        {
          id: "TechniciansComing",
          description:
            "Technicians travelling to the site. The Technician Travel Dynamics count their remaining distance down to zero.",
          colorId: "Technician",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "TechnicianTravelDynamics" }],
          x: 57 * GRID_SIZE,
          y: 53 * GRID_SIZE,
        },
        {
          id: "AvailableTechnicians",
          description:
            "Technicians on site and ready to be paired with a machine that needs repair.",
          colorId: "Technician",
          dynamicsEnabled: false,
          x: 93 * GRID_SIZE,
          y: 53 * GRID_SIZE,
        },
        {
          id: "MachinesToRepair",
          description:
            "Broken machines whose technician has been dispatched, queued until one is free to start the repair.",
          colorId: "Machine",
          dynamicsEnabled: false,
          x: 74 * GRID_SIZE,
          y: 39 * GRID_SIZE,
        },
      ],
      transitions: [
        {
          id: "ProductionSuccess",
          description:
            "The batch completes once transformation progress reaches 100%: a good product ships and the machine returns to the available pool, keeping its wear.",
          inputArcs: [
            {
              placeId: "MachinesProducing",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "GoodProduct",
              weight: 1,
            },
            {
              placeId: "AvailableMachines",
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: `// Production finishes when the batch's transformation progress (advanced by
// the Production Dynamics) reaches 100%.
return input.MachinesProducing[0].transformation_progress >= 1;`,
          transitionKernelCode: `// On success the machine returns to the AvailableMachines pool, carrying its
// accumulated damage with it. The GoodProduct output place is uncoloured, so
// it simply gains a token (no attributes to set here).
return {
  AvailableMachines: [
    { machine_damage_ratio: input.MachinesProducing[0].machine_damage_ratio }
  ],
};`,
          x: 48 * GRID_SIZE,
          y: -15 * GRID_SIZE,
        },
        {
          id: "MachineFail",
          description:
            "A producing machine breaks down, ruining the batch. The hazard is the damage ratio raised to the 100th power, so failure is rare until a machine is badly worn.",
          inputArcs: [
            {
              placeId: "MachinesProducing",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "BadProduct",
              weight: 1,
            },
            {
              placeId: "BrokenMachines",
              weight: 1,
            },
          ],
          lambdaType: "stochastic",
          lambdaCode: `// Failure competes with Production Success on the same producing machine.
// Raising the damage ratio (in [0,1]) to the 100th power keeps the hazard
// almost zero for healthy machines and only spikes as damage approaches 1,
// so machines mostly fail when they are already badly worn.
return input.MachinesProducing[0].machine_damage_ratio ** 100;`,
          transitionKernelCode: `// A failed machine moves to BrokenMachines, keeping its damage ratio so the
// downstream repair flow knows how much damage to undo.
return {
  BrokenMachines: [
    {
      machine_damage_ratio: input.MachinesProducing[0].machine_damage_ratio
    }
  ],
};`,
          x: 48 * GRID_SIZE,
          y: -7 * GRID_SIZE,
        },
        {
          id: "StartProduction",
          description:
            "Pairs one unit of raw material with an idle machine and starts a batch, resetting the machine's transformation progress to zero.",
          inputArcs: [
            {
              placeId: "RawMaterial",
              weight: 1,
              type: "standard",
            },
            {
              placeId: "AvailableMachines",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "MachinesProducing",
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: `// Always enabled: production starts as soon as the input arcs are satisfied
// (one RawMaterial token and one AvailableMachine token).
return true;`,
          transitionKernelCode: `// Move the chosen machine into MachinesProducing with progress reset to 0,
// preserving whatever damage it has already accumulated.
return {
  MachinesProducing: [
    {
      machine_damage_ratio: input.AvailableMachines[0].machine_damage_ratio,
      transformation_progress: 0
    }
  ],
};`,
          x: 6 * GRID_SIZE,
          y: -15 * GRID_SIZE,
        },
        {
          id: "FinishRepair",
          description:
            "Once the repair dynamics have driven a machine's damage to zero, it returns to the available pool fully repaired.",
          inputArcs: [
            {
              placeId: "MachinesBeingRepaired",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "AvailableMachines",
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: `// Repair is complete once the Reparation Dynamics have driven the machine's
// damage ratio down to 0 (or below).
return input.MachinesBeingRepaired[0].machine_damage_ratio <= 0;`,
          transitionKernelCode: `// Return the fully-repaired machine to the AvailableMachines pool with its
// damage reset to 0, ready to start producing again.
return {
  AvailableMachines: [
    { machine_damage_ratio: 0 }
  ],
};`,
          x: -22 * GRID_SIZE,
          y: 27 * GRID_SIZE,
        },
        {
          id: "CallTechnician",
          description:
            "Dispatches a technician for a broken machine (starting 10 distance units away) and queues the machine for repair.",
          inputArcs: [
            {
              placeId: "BrokenMachines",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "TechniciansComing",
              weight: 1,
            },
            {
              placeId: "MachinesToRepair",
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: `// Always enabled: as soon as a machine is broken we dispatch a technician.
return true;`,
          transitionKernelCode: `// Park the broken machine in MachinesToRepair (passing the token straight
// through) and dispatch a technician who starts 10 units away; the Technician
// Travel Dynamics then count that distance down to 0.
return {
  MachinesToRepair: input.BrokenMachines,
  TechniciansComing: [
    { distance_to_site: 10 }
  ],
};`,
          x: 38 * GRID_SIZE,
          y: 49 * GRID_SIZE,
        },
        {
          id: "TechnicianReady",
          description:
            "A travelling technician arrives on site (remaining distance zero) and becomes available for repair work.",
          inputArcs: [
            {
              placeId: "TechniciansComing",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "AvailableTechnicians",
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: `// The technician has arrived once their remaining travel distance hits 0.
return input.TechniciansComing[0].distance_to_site <= 0;`,
          transitionKernelCode: `// The arrived technician joins the AvailableTechnicians pool, ready to be
// paired with a machine in the Start Repair transition.
return {
  AvailableTechnicians: [
    { distance_to_site: 0 }
  ],
};`,
          x: 75 * GRID_SIZE,
          y: 53 * GRID_SIZE,
        },
        {
          id: "StartRepair",
          description:
            "Pairs an available technician with a waiting machine and begins working its damage back down.",
          inputArcs: [
            {
              placeId: "AvailableTechnicians",
              weight: 1,
              type: "standard",
            },
            {
              placeId: "MachinesToRepair",
              weight: 1,
              type: "standard",
            },
          ],
          outputArcs: [
            {
              placeId: "MachinesBeingRepaired",
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: `// Always enabled: repair begins as soon as both input arcs are satisfied,
// i.e. an available technician AND a machine waiting to be repaired.
return true;`,
          transitionKernelCode: `// Pair the technician with the waiting machine: move it into
// MachinesBeingRepaired (carrying its current damage), where the Reparation
// Dynamics will steadily reduce the damage until Finish Repair fires.
return {
  MachinesBeingRepaired: [
    { machine_damage_ratio: input.MachinesToRepair[0].machine_damage_ratio }
  ],
};`,
          x: 109 * GRID_SIZE,
          y: 32 * GRID_SIZE,
        },
      ],
      types: [
        {
          id: "Machine",
          description:
            "A machine idle, broken, or under repair, tracked by its accumulated damage ratio (0 = pristine, 1 = certain failure).",
          iconSlug: "circle",
          displayColor: "#3b82f6",
          elements: [
            {
              id: "machine_damage_ratio",
              type: "real",
            },
          ],
        },
        {
          id: "MachineProducingProduct",
          description:
            "A machine mid-batch: its damage ratio plus the batch's transformation progress (complete at 1).",
          iconSlug: "circle",
          displayColor: "#733bf6ff",
          elements: [
            {
              id: "machine_damage_ratio",
              type: "real",
            },
            {
              id: "transformation_progress",
              type: "real",
            },
          ],
        },
        {
          id: "Technician",
          description:
            "A repair technician, tracked by their remaining travel distance to the site.",
          iconSlug: "circle",
          displayColor: "#3bf689ff",
          elements: [
            {
              id: "distance_to_site",
              type: "real",
            },
          ],
        },
      ],
      differentialEquations: [
        {
          id: "ReparationDynamics",
          colorId: "Machine",
          arity: 1,
          code: `// Applies to machines in the MachinesBeingRepaired place. Dynamics return the
// DERIVATIVE of each attribute, so a negative value means the damage ratio
// falls steadily at the repair rate until Finish Repair fires at 0.
return {
  machine_damage_ratio: -parameters.damage_reparation_per_second
};`,
        },
        {
          id: "ProductionDynamics",
          colorId: "MachineProducingProduct",
          arity: 1,
          code: `// Applies to machines actively producing (the MachinesProducing place).
// While producing, the machine accumulates damage at \`damage_per_second\` and
// its transformation_progress advances at 0.5/sec (so a batch takes ~2 sec to
// reach the progress >= 1 completion threshold). More time producing means
// more accumulated damage, which feeds the Machine Fail hazard.
return {
  machine_damage_ratio: parameters.damage_per_second,
  transformation_progress: 1 / 2
};`,
        },
        {
          id: "TechnicianTravelDynamics",
          colorId: "Technician",
          arity: 1,
          code: `// Applies to technicians in the TechniciansComing place. They close the gap
// to the site at a constant 2 units/sec; once distance_to_site reaches 0 the
// Technician Ready transition can fire. (Dynamics return derivatives.)
return {
  distance_to_site: -2
};`,
        },
      ],
      parameters: [
        {
          id: "damage_per_second",
          name: "Damage Per Second",
          type: "real",
          defaultValue: "0.05",
        },
        {
          id: "damage_reparation_per_second",
          name: "Damage Reparation Per Second",
          type: "real",
          defaultValue: "0.333",
        },
      ],
      metrics: [
        {
          id: "good_products",
          description: "Cumulative count of products that passed and shipped.",
          code: `return state.places.GoodProduct.count;`,
        },
        {
          id: "defective_products",
          description: "Cumulative count of products that came out defective.",
          code: `return state.places.BadProduct.count;`,
        },
        {
          id: "yield",
          description:
            "Share of finished products that were good rather than defective.",
          code: `const good = state.places.GoodProduct.count;
const bad = state.places.BadProduct.count;
const total = good + bad;
return total === 0 ? 1 : good / total;`,
        },
        {
          id: "machines_down",
          description:
            "Machines that are broken, waiting for a technician, or being repaired (i.e. not producing).",
          code: `return (
  state.places.BrokenMachines.count +
  state.places.MachinesToRepair.count +
  state.places.MachinesBeingRepaired.count
);`,
        },
        {
          id: "average_machine_damage",
          description:
            "Mean damage ratio across machines that are available or currently producing.",
          code: `const fleet = state.places.AvailableMachines.tokens.concat(
  state.places.MachinesProducing.tokens,
);
if (fleet.length === 0) return 0;
return fleet.reduce((sum, m) => sum + m.machine_damage_ratio, 0) / fleet.length;`,
        },
      ],
      scenarios: [
        {
          id: "default_production",
          description:
            "Configurable raw material, machine count, and initial machine damage.",
          scenarioParameters: [
            { type: "integer", id: "raw_material", default: 10 },
            { type: "integer", id: "machines_count", default: 3 },
            { type: "ratio", id: "initial_machine_damage", default: 0 },
          ],
          parameterOverrides: {},
          initialState: {
            type: "adhoc",
            content: {
              variables: [
                {
                  name: "raw_material",
                  type: "integer",
                  expression: "10",
                  exposed: true,
                  optimize: null,
                },
                {
                  name: "machines_count",
                  type: "integer",
                  expression: "3",
                  exposed: true,
                  optimize: null,
                },
                {
                  name: "initial_machine_damage",
                  type: "ratio",
                  expression: "0",
                  exposed: true,
                  optimize: null,
                },
              ],
              netParameters: [],
              places: {
                RawMaterial: {
                  kind: "uncoloured",
                  count: {
                    expression: "scenario.raw_material",
                    optimize: null,
                  },
                },
                AvailableMachines: {
                  kind: "coloured",
                  variables: [],
                  rows: [
                    {
                      kind: "template",
                      count: {
                        expression: "scenario.machines_count",
                        optimize: null,
                      },
                      cells: [
                        {
                          expression: "scenario.initial_machine_damage",
                          optimize: null,
                        },
                      ],
                    },
                  ],
                  sharedColumns: {},
                },
              },
            },
          },
        },
      ],
    },
  };
