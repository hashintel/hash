import { exampleCatalog, loadExample } from "../../../../../examples/catalog";

import type { SDCPN } from "@hashintel/petrinaut-core";

type CoreExampleName =
  keyof typeof import("@hashintel/petrinaut-core/examples");

/** One row of "Load example": its text, and how to get the net it opens. */
export type ExampleListing = {
  readonly id: string;
  /** The menu's own text, which may differ from the title the net opens with. */
  readonly label: string;
  readonly load: () => Promise<{
    readonly title: string;
    readonly petriNetDefinition: SDCPN;
  }>;
};

/** A net Petrinaut ships, loaded with the rest of them when first asked for. */
const coreExample = (
  id: string,
  label: string,
  exportName: CoreExampleName,
): ExampleListing => ({
  id,
  label,
  load: async () => {
    const examples = await import("@hashintel/petrinaut-core/examples");

    return examples[exportName];
  },
});

const coreExamples: readonly ExampleListing[] = [
  coreExample("sir-model", "SIR Model", "sirModel"),
  coreExample("sir-mass-action", "SIR Mass-Action Model", "sirMassActionModel"),
  coreExample("cafe-queue", "Café Queue", "cafeQueue"),
  coreExample("bakery-counter", "Bakery Counter", "bakeryCounter"),
  coreExample("drone-patrol", "Drone Patrol", "dronePatrol"),
  coreExample(
    "deployment-pipeline",
    "Deployment Pipeline",
    "deploymentPipelineSDCPN",
  ),
  coreExample(
    "production-machines",
    "Production with Machine Failure",
    "productionMachines",
  ),
  coreExample(
    "supply-chain-stochastic",
    "Supply Chain with Disruption",
    "supplyChainWithDisruption",
  ),
  coreExample(
    "probabilistic-satellites",
    "Probabilistic Satellite Launcher",
    "probabilisticSatellitesSDCPN",
  ),
  coreExample(
    "satellites-attraction",
    "Satellites with Attraction",
    "satellitesWithAttraction",
  ),
  coreExample(
    "planets-and-satellites",
    "Planets and Satellites",
    "planetsAndSatellites",
  ),
  coreExample(
    "supply-chain-profit",
    "Supply Chain Profit",
    "supplyChainProfit",
  ),
  coreExample(
    "vaccination-campaign",
    "Vaccination Campaign",
    "vaccinationCampaign",
  ),
  coreExample("bicycle-assembly", "Bicycle Assembly", "bicycleAssembly"),
  coreExample("wheel-truing", "Wheel Truing", "wheelTruing"),
];

/**
 * The models this website keeps as files: every one its catalog lists, so a
 * model added to the catalog is under "Load example" as well.
 */
const websiteExamples: readonly ExampleListing[] = exampleCatalog
  .filter((entry) => entry.source.kind === "model-file")
  .map((entry) => ({
    id: entry.slug,
    label: entry.title,
    load: async () => {
      const { catalog, definition } = await loadExample(entry.slug);

      return { title: catalog.title, petriNetDefinition: definition };
    },
  }));

/** The nets under "Load example", in menu order: Petrinaut's own, then the website's. */
export const exampleList: readonly ExampleListing[] = [
  ...coreExamples,
  ...websiteExamples,
];
