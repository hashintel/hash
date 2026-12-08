import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../hir";
import { checkSDCPN } from "../lsp/language-service/checker";
import {
  createLanguageServers,
  syncLanguageServers,
} from "../lsp/language-service/language-servers";
import { isEntityName } from "../validation/entity-name";
import {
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

import type { SDCPN } from "../types/sdcpn";
import type { EntityNameKind } from "../validation/entity-name";

/** Every name of a document with its kind, the nets of its components included. */
const namesOf = (sdcpn: SDCPN): [EntityNameKind, string][] => {
  const named = (kind: EntityNameKind, items: readonly { name: string }[]) =>
    items.map(({ name }): [EntityNameKind, string] => [kind, name]);
  const components = sdcpn.components ?? [];
  return [
    ...[sdcpn, ...components].flatMap((net) => [
      ...named("place", net.places),
      ...named("transition", net.transitions),
      ...named("componentInstance", net.componentInstances ?? []),
      ...named("type", net.types),
      ...net.types.flatMap((type) => named("typeElement", type.elements)),
      ...named("differentialEquation", net.differentialEquations),
      ...named("parameter", net.parameters),
    ]),
    ...named("component", components),
    ...named("metric", sdcpn.metrics ?? []),
    ...(sdcpn.scenarios ?? []).flatMap((scenario) => [
      ...named("scenario", [scenario]),
      ...named("scenarioParameter", scenario.scenarioParameters),
    ]),
  ];
};

const EXAMPLES = [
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

    it("names every object in the form of its kind", () => {
      expect(
        namesOf(example.petriNetDefinition).filter(
          ([kind, name]) => !isEntityName(kind, name),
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
