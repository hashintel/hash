import type { Scenario } from "../types/sdcpn";

/** What a scenario is shown as: its name, or its id where it has none. */
export const scenarioLabel = (
  scenario: Pick<Scenario, "id" | "name">,
): string => {
  const name = scenario.name?.trim();
  return name === undefined || name === "" ? scenario.id : name;
};
