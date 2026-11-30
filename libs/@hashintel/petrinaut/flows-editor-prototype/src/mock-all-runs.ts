/**
 * MOCK: the 14 runs of 6 flows the All runs page lists, newest first (spec "One data set for every option").
 * Run ids, times and durations are written as the page shows them; the run store only holds the Monthly supplier
 * review's own runs, so a row opens its run when the store has one with that id, else its flow's Logs.
 */
import type { RunOutcome } from "./run-history";

export type AllRunsRow = {
  id: string;
  flowId: string;
  flow: string;
  outcome: RunOutcome;
  status: string;
  trigger: "manual" | "schedule" | "responsive";
  startedBy: string;
  /** The person who started a manual run, for the Started by filter. */
  person?: string;
  when: string;
  duration: string;
  web: string;
};

export const allRunsRows: AllRunsRow[] = [
  { id: "DF34", flowId: "monthly-supplier-review", flow: "Monthly supplier review", outcome: "running", status: "Running, 0 of 20", trigger: "manual", startedBy: "Manual, Dora", person: "Dora", when: "Today, 10:42", duration: "5 s", web: "@hash" },
  { id: "A91E", flowId: "purity-check", flow: "Purity check", outcome: "needsReview", status: "Needs review", trigger: "responsive", startedBy: "When a Shipment changes", when: "Today, 09:30", duration: "1h 12m", web: "@hash" },
  { id: "7B20", flowId: "new-shipment-intake", flow: "New shipment intake", outcome: "abandoned", status: "Cancelled", trigger: "manual", startedBy: "Manual, Tom Okafor", person: "Tom Okafor", when: "Today, 09:12", duration: "40 s", web: "@hash" },
  { id: "2C07", flowId: "monthly-supplier-review", flow: "Monthly supplier review", outcome: "warnings", status: "Done, 2 of 20 suppliers failed", trigger: "manual", startedBy: "Manual, Dora", person: "Dora", when: "Today, 08:15", duration: "1m 52s", web: "@hash" },
  { id: "C3D8", flowId: "weekly-stock-summary", flow: "Weekly stock summary", outcome: "error", status: "Failed at Send summary email", trigger: "schedule", startedBy: "Schedule, weekly", when: "Today, 08:00", duration: "9 s", web: "@hash" },
  { id: "4F6A", flowId: "supplier-certificates", flow: "Supplier certificates", outcome: "error", status: "Failed at Send reminder email", trigger: "manual", startedBy: "Manual, Maya Patel", person: "Maya Patel", when: "Today, 07:40", duration: "12 s", web: "@hash" },
  { id: "E55B", flowId: "quality-incident-follow-up", flow: "Quality incident follow-up", outcome: "error", status: "Failed at Send incident email", trigger: "responsive", startedBy: "When an Incident is created", when: "Today, 06:18", duration: "8 s", web: "@dora" },
  { id: "91AF", flowId: "quality-incident-follow-up", flow: "Quality incident follow-up", outcome: "needsReview", status: "Needs review", trigger: "responsive", startedBy: "When an Incident is created", when: "Yesterday, 16:05", duration: "18h 37m", web: "@dora" },
  { id: "3E1D", flowId: "supplier-certificates", flow: "Supplier certificates", outcome: "completed", status: "Done", trigger: "schedule", startedBy: "Schedule, daily", when: "Yesterday, 16:00", duration: "1m 12s", web: "@hash" },
  { id: "5D02", flowId: "purity-check", flow: "Purity check", outcome: "completed", status: "Done", trigger: "responsive", startedBy: "When a Shipment changes", when: "Yesterday, 15:20", duration: "2m 10s", web: "@hash" },
  { id: "8C44", flowId: "monthly-supplier-review", flow: "Monthly supplier review", outcome: "error", status: "Failed at Quality sign-off", trigger: "manual", startedBy: "Manual, Dora", person: "Dora", when: "Yesterday, 11:20", duration: "3m 02s", web: "@hash" },
  { id: "0B7C", flowId: "purity-check", flow: "Purity check", outcome: "completed", status: "Done", trigger: "responsive", startedBy: "When a Shipment changes", when: "Yesterday, 09:02", duration: "2m 04s", web: "@hash" },
  { id: "6698", flowId: "monthly-supplier-review", flow: "Monthly supplier review", outcome: "completed", status: "Done", trigger: "schedule", startedBy: "Schedule, monthly", when: "Yesterday, 09:00", duration: "2m 04s", web: "@hash" },
  { id: "F2A0", flowId: "new-shipment-intake", flow: "New shipment intake", outcome: "completed", status: "Done", trigger: "manual", startedBy: "Manual, Tom Okafor", person: "Tom Okafor", when: "Yesterday, 07:10", duration: "55 s", web: "@hash" },
];
