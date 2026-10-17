/**
 * PROTOTYPE DATA — policy levers the net format does not carry yet. The same
 * rows show for every net in the edit sidebar's Specification tab and open
 * in the prototype specification panel. A lever names the transition a
 * policy may act on and what it may change about it.
 */
export type PrototypeLeverKind = "rate" | "token-field" | "enabling";

export type PrototypeLever = {
  id: string;
  name: string;
  /** The transition the policy acts on. */
  transition: string;
  kind: PrototypeLeverKind;
  /** The team or system that owns the decision. */
  owner: string;
  /** Lowest and highest value the policy may set, as text. */
  range: string;
  description: string;
};

export const PROTOTYPE_LEVER_KIND_LABELS: Record<PrototypeLeverKind, string> = {
  rate: "Rate",
  "token-field": "Token field",
  enabling: "Enabling",
};

export const PROTOTYPE_LEVERS: readonly PrototypeLever[] = [
  {
    id: "proto-lever-production-rate",
    name: "Start production batch",
    transition: "Start production batch",
    kind: "rate",
    owner: "Scheduler",
    range: "0.5 – 4 batches per day",
    description:
      "How often a new batch is started. The scheduler slows production when finished goods pile up and speeds it up when backorders grow.",
  },
  {
    id: "proto-lever-maintenance-rate",
    name: "Preventive maintenance",
    transition: "Preventive maintenance",
    kind: "rate",
    owner: "Scheduler",
    range: "0 – 1 per machine per week",
    description:
      "How often a healthy machine is taken down for maintenance. Trades production time now against breakdowns later.",
  },
  {
    id: "proto-lever-production-mix",
    name: "Start production batch",
    transition: "Start production batch",
    kind: "token-field",
    owner: "Scheduler",
    range: "product ∈ {A, B}",
    description:
      "Which product the next batch makes, written to the batch token's product field.",
  },
  {
    id: "proto-lever-supplier-a",
    name: "Order from reliable supplier A",
    transition: "Order from reliable supplier A",
    kind: "rate",
    owner: "Purchasing",
    range: "0 – 2 orders per week",
    description:
      "How often purchasing orders from the reliable, higher-priced supplier.",
  },
  {
    id: "proto-lever-supplier-b",
    name: "Order from low-cost supplier B",
    transition: "Order from low-cost supplier B",
    kind: "rate",
    owner: "Purchasing",
    range: "0 – 2 orders per week",
    description:
      "How often purchasing orders from the low-cost supplier, whose deliveries are late more often.",
  },
];
