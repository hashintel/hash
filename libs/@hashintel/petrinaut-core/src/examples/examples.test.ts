import { describe, expect, it } from "vitest";

import { metricBodiesOf } from "../expression";
import { compileHirArtifacts } from "../hir";
import { checkSDCPN } from "../lsp/language-service/checker";
import {
  createLanguageServers,
  syncLanguageServers,
} from "../lsp/language-service/language-servers";
import { checkEntityNames } from "../validation/check-entity-names";
import {
  bakeryCounter,
  bicycleAssembly,
  cafeQueue,
  deploymentPipelineSDCPN,
  dronePatrol,
  planetsAndSatellites,
  probabilisticSatellitesSDCPN,
  productionMachines,
  satellitesWithAttraction,
  sirMassActionModel,
  sirModel,
  supplyChainProfit,
  supplyChainWithDisruption,
  vaccinationCampaign,
  wheelTruing,
} from "./index";

const EXAMPLES = [
  bakeryCounter,
  bicycleAssembly,
  cafeQueue,
  deploymentPipelineSDCPN,
  dronePatrol,
  planetsAndSatellites,
  probabilisticSatellitesSDCPN,
  productionMachines,
  satellitesWithAttraction,
  sirMassActionModel,
  sirModel,
  supplyChainProfit,
  supplyChainWithDisruption,
  vaccinationCampaign,
  wheelTruing,
];

describe.each(EXAMPLES.map((example) => [example.title, example] as const))(
  "example %s",
  (_title, example) => {
    it("compiles every item through the HIR pipeline", () => {
      const { failures } = compileHirArtifacts(example.petriNetDefinition);
      expect(
        failures.map((failure) => ({
          itemId: failure.itemId,
          messages: failure.diagnostics.map((diag) => diag.message),
        })),
      ).toEqual([]);
    });

    it("writes every metric as an expression that checks", () => {
      const metrics = example.petriNetDefinition.metrics ?? [];
      expect(
        metrics
          .filter(
            (metric) =>
              metric.expression === undefined ||
              metric.expression.trim() === "",
          )
          .map((metric) => metric.name),
      ).toEqual([]);
      // An expression that does not check has no body to compile.
      const bodies = metricBodiesOf(example.petriNetDefinition);
      expect(
        metrics
          .filter((_, index) => bodies[index] === "")
          .map(({ name }) => name),
      ).toEqual([]);
    });

    it("names every object in the form of its kind, and no two alike in a namespace", () => {
      expect(
        checkEntityNames(example.petriNetDefinition).map(
          ({ message }) => message,
        ),
      ).toEqual([]);
    });

    it("passes the LSP check with no diagnostics", () => {
      const servers = createLanguageServers();
      syncLanguageServers(servers, example.petriNetDefinition);
      const result = checkSDCPN(example.petriNetDefinition, servers);
      expect(
        result.itemDiagnostics.map((item) => ({
          itemId: item.itemId,
          messages: item.diagnostics.map((diag) => diag.messageText),
        })),
      ).toEqual([]);
      expect(result.isValid).toBe(true);
    });
  },
);
