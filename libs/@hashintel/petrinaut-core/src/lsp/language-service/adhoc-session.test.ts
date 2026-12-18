import { describe, expect, it } from "vitest";

import { adHocSlotKey } from "../../scenario/ad-hoc/ad-hoc-scenario";
import { SDCPNLanguageServer } from "./create-sdcpn-language-service";
import { createSDCPN } from "./create-sdcpn.test-helpers";
import { getItemFilePath } from "./file-paths";

import type {
  AdHocScenarioState,
  AdHocSlot,
} from "../../scenario/ad-hoc/ad-hoc-scenario";
import type { AdHocSessionData } from "./generate-virtual-files";

/**
 * A net mirroring the satellites example: a coloured place plus a net-level
 * parameter, both referenced from ad-hoc value expressions.
 */
const SDCPN = createSDCPN({
  types: [
    {
      id: "c1",
      elements: [
        { name: "x", type: "real" },
        { name: "worn", type: "boolean" },
      ],
    },
  ],
  places: [{ id: "pl1", name: "Space", colorId: "c1" }],
  parameters: [{ id: "p1", name: "planet_radius", type: "real" }],
});

const SESSION_ID = "adhoc1";

function makeState(
  overrides: Partial<AdHocScenarioState> = {},
): AdHocScenarioState {
  return {
    variables: [
      {
        name: "altitude",
        type: "real",
        expression: "parameters.planet_radius + 400",
        optimize: null,
      },
    ],
    netParameters: [],
    places: {
      pl1: {
        kind: "coloured",
        variables: [
          { name: "angle", type: "real", expression: "i * 2", optimize: null },
        ],
        rows: [
          {
            kind: "template",
            count: { expression: "3", optimize: null },
            cells: [
              { expression: "scenario.altitude + angle", optimize: null },
              { expression: "i === count - 1", optimize: null },
            ],
          },
        ],
        sharedColumns: {},
      },
    },
    ...overrides,
  };
}

function makeServer(state: AdHocScenarioState): SDCPNLanguageServer {
  const server = new SDCPNLanguageServer();
  server.syncFiles(SDCPN);
  const session: AdHocSessionData = { sessionId: SESSION_ID, state };
  server.syncAdHocFiles(SDCPN, session);
  return server;
}

function slotDiagnostics(
  server: SDCPNLanguageServer,
  slot: AdHocSlot,
): string[] {
  const filePath = getItemFilePath("adhoc-value-code", {
    sessionId: SESSION_ID,
    slotKey: adHocSlotKey(slot),
  });
  return [
    ...server.getSyntacticDiagnostics(filePath),
    ...server.getSemanticDiagnostics(filePath),
  ].map((diagnostic) =>
    typeof diagnostic.messageText === "string"
      ? diagnostic.messageText
      : diagnostic.messageText.messageText,
  );
}

describe("ad-hoc session diagnostics", () => {
  it("accepts expressions using parameters, scenario variables, i, count, and place variables", () => {
    const server = makeServer(makeState());
    expect(
      slotDiagnostics(server, {
        target: { kind: "variable", placeId: null, index: 0 },
        part: "expression",
      }),
    ).toEqual([]);
    expect(
      slotDiagnostics(server, {
        target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
        part: "expression",
      }),
    ).toEqual([]);
    expect(
      slotDiagnostics(server, {
        target: { kind: "cell", placeId: "pl1", row: 0, column: 1 },
        part: "expression",
      }),
    ).toEqual([]);
  });

  it("a dynamic row's count sees the place's Variables but not i or count", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    const row = place.rows[0];
    if (row?.kind !== "template") {
      throw new Error("fixture row should be a template");
    }
    row.count = { expression: "angle + 1", optimize: null };

    expect(
      slotDiagnostics(makeServer(state), {
        target: { kind: "count", placeId: "pl1", row: 0 },
        part: "expression",
      }),
    ).toEqual([]);

    row.count = { expression: "i + 1", optimize: null };
    const diagnostics = slotDiagnostics(makeServer(state), {
      target: { kind: "count", placeId: "pl1", row: 0 },
      part: "expression",
    });
    expect(diagnostics.join("\n")).toContain("Cannot find name 'i'");
  });

  it("rejects a numeric expression in a boolean cell", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    place.rows[0]!.cells[1] = { expression: "1 + 2", optimize: null };

    const diagnostics = slotDiagnostics(makeServer(state), {
      target: { kind: "cell", placeId: "pl1", row: 0, column: 1 },
      part: "expression",
    });
    expect(diagnostics.join("\n")).toContain("boolean");
  });

  it("accepts a UUID string in a uuid cell and in the value its column shares, and rejects a boolean", () => {
    const net = createSDCPN({
      types: [{ id: "c1", elements: [{ name: "id", type: "uuid" }] }],
      places: [{ id: "pl1", name: "Parts", colorId: "c1" }],
    });
    const cell = (expression: string): string[] => {
      const server = new SDCPNLanguageServer();
      server.syncFiles(net);
      server.syncAdHocFiles(net, {
        sessionId: SESSION_ID,
        state: {
          variables: [],
          netParameters: [],
          places: {
            pl1: {
              kind: "coloured",
              variables: [],
              rows: [
                { kind: "fixed", cells: [{ expression, optimize: null }] },
              ],
              sharedColumns: {},
            },
          },
        },
      });
      return slotDiagnostics(server, {
        target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
        part: "expression",
      });
    };
    const shared = (expression: string): string[] => {
      const server = new SDCPNLanguageServer();
      server.syncFiles(net);
      server.syncAdHocFiles(net, {
        sessionId: SESSION_ID,
        state: {
          variables: [],
          netParameters: [],
          places: {
            pl1: {
              kind: "coloured",
              variables: [],
              rows: [],
              sharedColumns: { id: { expression, optimize: null } },
            },
          },
        },
      });
      return slotDiagnostics(server, {
        target: { kind: "column", placeId: "pl1", column: 0 },
        part: "expression",
      });
    };

    // The placeholder of an empty uuid cell is a string of this form.
    const uuid = '"ba18fe91-efe2-4bcd-8354-f166209e2e20"';
    expect(cell(uuid)).toEqual([]);
    expect(shared(uuid)).toEqual([]);
    expect(cell("true").join("\n")).toContain("boolean");
  });

  it("rejects an unknown identifier", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    place.rows[0]!.cells[0] = { expression: "wibble + 1", optimize: null };

    const diagnostics = slotDiagnostics(makeServer(state), {
      target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
      part: "expression",
    });
    expect(diagnostics.join("\n")).toContain("wibble");
  });

  it("keeps `i` out of scope in optimize bounds", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    place.rows[0]!.cells[0] = {
      expression: "1",
      optimize: { min: "i", max: "10", scale: "linear" },
    };

    const server = makeServer(state);
    const diagnostics = slotDiagnostics(server, {
      target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
      part: "min",
    });
    expect(diagnostics.join("\n")).toContain("i");
    expect(
      slotDiagnostics(server, {
        target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
        part: "max",
      }),
    ).toEqual([]);
  });

  it("keeps a place variable's own and later siblings out of its scope", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    place.variables = [
      { name: "angle", type: "real", expression: "angle + 1", optimize: null },
      { name: "later", type: "real", expression: "angle * 2", optimize: null },
    ];

    const server = makeServer(state);
    // Self-reference fails, mirroring the generated const-declaration order.
    expect(
      slotDiagnostics(server, {
        target: { kind: "variable", placeId: "pl1", index: 0 },
        part: "expression",
      }).join("\n"),
    ).toContain("angle");
    // An earlier sibling stays visible.
    expect(
      slotDiagnostics(server, {
        target: { kind: "variable", placeId: "pl1", index: 1 },
        part: "expression",
      }),
    ).toEqual([]);
  });

  it("ignores a reserved word used as a place variable name", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    // `range` is a scenario helper; declaring it ambiently would break every
    // slot file in the place.
    place.variables = [
      { name: "range", type: "real", expression: "1", optimize: null },
    ];
    place.rows[0]!.cells[0] = {
      expression: "scenario.altitude + 1",
      optimize: null,
    };

    const server = makeServer(state);
    expect(
      slotDiagnostics(server, {
        target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
        part: "expression",
      }),
    ).toEqual([]);
  });

  it("generates no file for an empty expression and removes files on kill", () => {
    const state = makeState();
    const place = state.places["pl1"];
    if (place?.kind !== "coloured") {
      throw new Error("fixture should be coloured");
    }
    place.rows[0]!.cells[0] = { expression: "", optimize: null };

    const server = makeServer(state);
    const emptyCellPath = getItemFilePath("adhoc-value-code", {
      sessionId: SESSION_ID,
      slotKey: adHocSlotKey({
        target: { kind: "cell", placeId: "pl1", row: 0, column: 0 },
        part: "expression",
      }),
    });
    expect(server.getAdHocFileNames(SESSION_ID)).not.toContain(emptyCellPath);
    expect(server.getAdHocFileNames(SESSION_ID).length).toBeGreaterThan(1);

    server.removeAdHocSession(SESSION_ID);
    expect(server.getAdHocFileNames(SESSION_ID)).toEqual([]);
  });
});
