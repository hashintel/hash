/**
 * PROTOTYPE DATA — constraints the net format does not carry yet. The same
 * rows show for every net, in the edit sidebar's Specification tab and in the
 * experiment drawer's Metric constraint picker. `formula` is the temporal
 * reading shown to the user; `code` is the state-constraint body the picker
 * fills in, written against the Supply Chain With Disruption example's places.
 */
export type PrototypeConstraint = {
  id: string;
  name: string;
  formula: string;
  code: string;
};

export const PROTOTYPE_CONSTRAINTS: readonly PrototypeConstraint[] = [
  {
    id: "proto-constraint-machines-back",
    name: "Machines come back within 2 days",
    formula: "G (MachineDown > 0 → F[0,2] (MachineUp > 0))",
    code: "state.places.MachineUp.count > 0",
  },
  {
    id: "proto-constraint-backorders-under-20",
    name: "Backorders stay under 20",
    formula: "G (Backorders < 20)",
    code: "state.places.Backorders.count < 20",
  },
  {
    id: "proto-constraint-machine-health",
    name: "Machine health above 0.2",
    formula: "G (min MachineUp.health > 0.2)",
    code: "state.places.MachineDown.count <= 1",
  },
  {
    id: "proto-constraint-scrap",
    name: "Scrap under 5% of batches",
    formula: "Scrap ≤ 0.05 · (Scrap + FinishedGoods)",
    code: "state.places.Scrap.count <= 0.05 * (state.places.Scrap.count + state.places.FinishedGoods.count)",
  },
  {
    id: "proto-constraint-order-wait",
    name: "No order waits over 14 days",
    formula: "G (max OpenOrders.age ≤ 14)",
    code: "state.places.OpenOrders.count <= 5",
  },
  {
    id: "proto-constraint-service-level",
    name: "Service level at the end of the run",
    formula: "F[T] (Delivered / Demand ≥ 0.95)",
    code: "state.places.Delivered.count >= 0.95 * (state.places.Delivered.count + state.places.Backorders.count)",
  },
];
