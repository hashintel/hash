import { describe, expect, it } from "vitest";

import { checkSDCPN } from "../../lsp/language-service/checker";
import { createSDCPN } from "../../lsp/language-service/create-sdcpn.test-helpers";
import {
  createLanguageServers,
  disposeLanguageServers,
  syncLanguageServers,
} from "../../lsp/language-service/language-servers";
import { normalizeSDCPN } from "../sdcpn-input";
import { migrateLegacyDynamics } from "./migrate-legacy-dynamics";

import type { SDCPN } from "../../types/sdcpn";
import type { SDCPNInput } from "../sdcpn-input";

const wholePlaceCode = `const k = parameters.k;
return tokens.map(({ x }) => ({ x: -k * x }));`;

const oneTokenCode = `const k = parameters.k;
const { x } = token;
return { x: -k * x };`;

const check = (sdcpn: SDCPN) => {
  const servers = createLanguageServers();
  try {
    syncLanguageServers(servers, sdcpn);
    return checkSDCPN(sdcpn, servers);
  } finally {
    disposeLanguageServers(servers);
  }
};

describe("migrateLegacyDynamics", () => {
  it("turns a place's legacy equation link into its first dynamics term", () => {
    const migrated = migrateLegacyDynamics({
      places: [
        { id: "linked", differentialEquationId: "de1" },
        {
          id: "both",
          differentialEquationId: "de1",
          dynamics: [{ differentialEquationId: "de2" }],
        },
        { id: "unlinked", differentialEquationId: null },
        { id: "current", dynamics: [{ differentialEquationId: "de2" }] },
      ],
    });
    expect(migrated.places).toEqual([
      { id: "linked", dynamics: [{ differentialEquationId: "de1" }] },
      {
        id: "both",
        dynamics: [
          { differentialEquationId: "de1" },
          { differentialEquationId: "de2" },
        ],
      },
      { id: "unlinked" },
      { id: "current", dynamics: [{ differentialEquationId: "de2" }] },
    ]);
  });

  it("gives an equation without an arity one token and rewrites its whole-place code", () => {
    const migrated = migrateLegacyDynamics({
      places: [],
      differentialEquations: [
        { id: "legacy", code: wholePlaceCode },
        { id: "pair", arity: 2, code: wholePlaceCode },
        { id: "current", arity: 1, code: oneTokenCode },
      ],
    });
    expect(migrated.differentialEquations).toEqual([
      { id: "legacy", arity: 1, code: oneTokenCode },
      { id: "pair", arity: 2, code: wholePlaceCode },
      { id: "current", arity: 1, code: oneTokenCode },
    ]);
  });

  it("keeps whole-place code it cannot rewrite exactly, as an arity-1 equation", () => {
    const code = "return tokens.map((t, index) => ({ x: index }));";
    const migrated = migrateLegacyDynamics({
      places: [],
      differentialEquations: [{ id: "indexed", code }],
    });
    expect(migrated.differentialEquations).toEqual([
      { id: "indexed", arity: 1, code },
    ]);
  });

  it("migrates components the same way", () => {
    const migrated = migrateLegacyDynamics({
      places: [],
      components: [
        {
          places: [{ id: "p", differentialEquationId: "de" }],
          differentialEquations: [{ id: "de", code: wholePlaceCode }],
        },
      ],
    });
    expect(migrated.components).toEqual([
      {
        places: [{ id: "p", dynamics: [{ differentialEquationId: "de" }] }],
        differentialEquations: [{ id: "de", arity: 1, code: oneTokenCode }],
      },
    ]);
  });

  it("is the identity on a current net", () => {
    const net = {
      places: [{ id: "p", dynamics: [{ differentialEquationId: "de" }] }],
      differentialEquations: [{ id: "de", arity: 1, code: oneTokenCode }],
    };
    expect(migrateLegacyDynamics(net)).toEqual(net);
  });

  it("makes a net saved with whole-place code pass the language check", () => {
    const legacy = createSDCPN({
      types: [{ id: "Fluid", elements: [{ id: "x", type: "real" }] }],
      places: [
        {
          id: "Tank",
          colorId: "Fluid",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "Decay" }],
        },
      ],
      parameters: [
        {
          id: "k",
          name: "Decay rate",
          type: "real",
          defaultValue: "1",
        },
      ],
      differentialEquations: [
        { id: "Decay", colorId: "Fluid", code: wholePlaceCode },
      ],
    });
    expect(check(legacy).isValid).toBe(false);
    const migrated = migrateLegacyDynamics(legacy);
    const result = check(migrated);
    expect(result.itemDiagnostics).toEqual([]);
    expect(result.isValid).toBe(true);
  });

  it("makes a net saved with whole-place code, before ids were readable, pass the language check once it is loaded", () => {
    // Stored JSON reaches the loader typed as the editor's own shape. The
    // equation is linked the old way, reads the whole place, and reads a
    // token attribute by a name that is not the id the attribute takes.
    const stored = {
      types: [
        {
          id: "c1",
          name: "Fluid",
          iconSlug: "circle",
          displayColor: "#FF0000",
          elements: [{ elementId: "e1", name: "fillLevel", type: "real" }],
        },
      ],
      places: [
        {
          id: "p1",
          name: "Storage tank",
          colorId: "c1",
          dynamicsEnabled: true,
          differentialEquationId: "de1",
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      parameters: [
        {
          id: "x1",
          name: "Decay rate",
          variableName: "k",
          type: "real",
          defaultValue: "1",
        },
      ],
      differentialEquations: [
        {
          id: "de1",
          name: "Decay",
          colorId: "c1",
          code: `const k = parameters.k;
return tokens.map(({ fillLevel }) => ({ fillLevel: -k * fillLevel }));`,
        },
      ],
    } as unknown as SDCPNInput;

    const loaded = normalizeSDCPN(stored);

    expect(loaded.places[0]).toMatchObject({
      id: "StorageTank",
      colorId: "Fluid",
      dynamics: [{ differentialEquationId: "Decay" }],
    });
    // The code takes the one-token form first, then the id of the attribute:
    // the local it goes on to read keeps its name.
    expect(loaded.differentialEquations).toEqual([
      {
        id: "Decay",
        colorId: "Fluid",
        arity: 1,
        code: `const k = parameters.k;
const { fill_level: fillLevel } = token;
return { fill_level: -k * fillLevel };`,
      },
    ]);
    const result = check(loaded);
    expect(result.itemDiagnostics).toEqual([]);
    expect(result.isValid).toBe(true);
  });
});
