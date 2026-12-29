import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  cruise,
  type ICruiseResult,
  type IDependency,
  type IModule,
} from "dependency-cruiser";
import extractTSConfig from "dependency-cruiser/config-utl/extract-ts-config";
import { describe, expect, test } from "vitest";

const repoRoot = fileURLToPath(new URL("../../../..", import.meta.url));
const appRoot = "apps/brunch-agent";
const libraryRoot = "libs/@hashintel/brunch-agent";
const questionKindsRoot = `${libraryRoot}/src/contracts/conversation/question-kinds/`;

const librarySourceRoots = ["src", "test"]
  .map((directory) => `${libraryRoot}/${directory}`)
  .filter((directory) => existsSync(`${repoRoot}/${directory}`));

const appConfigFiles = readdirSync(`${repoRoot}/${appRoot}`)
  .filter((fileName) => fileName.endsWith(".config.ts"))
  .map((fileName) => `${appRoot}/${fileName}`);

const sourceRoots = [
  `${appRoot}/src`,
  `${appRoot}/test`,
  ...appConfigFiles,
  ...librarySourceRoots,
];

interface PackageManifest {
  readonly name: string;
  readonly exports?: Readonly<
    Record<
      string,
      { readonly types?: string; readonly "@dev/source"?: string } | string
    >
  >;
}

interface PackageAlias {
  readonly alias: string;
  readonly name: string;
  readonly onlyModule: boolean;
}

const libraryManifest = JSON.parse(
  readFileSync(join(repoRoot, libraryRoot, "package.json"), "utf8"),
) as PackageManifest;

const packageAliases = Object.entries(libraryManifest.exports ?? {}).flatMap(
  ([subpath, target]): PackageAlias[] => {
    // An entry whose types are built declarations is followed into its
    // source, so the graph checks what the declarations are built from.
    const sourcePath =
      typeof target === "string"
        ? target
        : (target["@dev/source"] ?? target.types);
    if (sourcePath === undefined) {
      return [];
    }

    return [
      {
        alias: join(repoRoot, libraryRoot, sourcePath),
        name:
          subpath === "."
            ? libraryManifest.name
            : `${libraryManifest.name}${subpath.slice(1)}`,
        // A pattern export (`./skills/*/SKILL.md`) maps each specifier it
        // matches to that file; every other entry matches its name exactly.
        onlyModule: !subpath.includes("*"),
      },
    ];
  },
);

interface ImportEdge {
  readonly source: string;
  readonly dependency: Pick<
    IDependency,
    "couldNotResolve" | "dependencyTypes" | "module" | "resolved"
  >;
}

const importEdgesFrom = (modules: readonly IModule[]): ImportEdge[] =>
  modules.flatMap((module) =>
    module.dependencies.map((dependency) => ({
      source: module.source,
      dependency,
    })),
  );

const importEdge = (
  source: string,
  module: string,
  resolved: string,
  couldNotResolve = false,
  dependencyTypes: IDependency["dependencyTypes"] = [],
): ImportEdge => ({
  source,
  dependency: { couldNotResolve, dependencyTypes, module, resolved },
});

const targetsOf = ({ dependency }: ImportEdge): readonly string[] => [
  dependency.module,
  dependency.resolved,
];

const describeEdge = (edge: ImportEdge): string =>
  `${edge.source} -> ${edge.dependency.module} (${edge.dependency.resolved})`;

const someTarget = (
  edge: ImportEdge,
  predicate: (target: string) => boolean,
): boolean => targetsOf(edge).some(predicate);

const isSourceModule = (modulePath: string): boolean =>
  modulePath.startsWith(`${appRoot}/src/`) ||
  modulePath.startsWith(`${libraryRoot}/src/`);

const isTestModule = (modulePath: string): boolean =>
  modulePath.startsWith(`${appRoot}/test/`) ||
  modulePath.startsWith(`${libraryRoot}/test/`);

const isFlueRuntime = (modulePath: string): boolean =>
  modulePath === "@flue/runtime" ||
  modulePath.startsWith("@flue/runtime/") ||
  modulePath.includes("/node_modules/@flue/runtime/");

const isAppModule = (modulePath: string): boolean =>
  modulePath.startsWith("apps/") || modulePath.startsWith("@apps/");

const isPackage = (modulePath: string, name: string): boolean =>
  modulePath === name ||
  modulePath.startsWith(`${name}/`) ||
  modulePath.includes(`/node_modules/${name}/`) ||
  modulePath.startsWith(`node_modules/${name}/`);

/** The question kinds are policy that the UI, the wire schema and the tool description all derive from. */
const isOutsideQuestionKinds = (modulePath: string): boolean =>
  modulePath.startsWith(`${libraryRoot}/src/client/ui/`) ||
  modulePath.startsWith(`${libraryRoot}/src/ui.ts`) ||
  modulePath.startsWith(
    `${libraryRoot}/src/contracts/conversation/offer-answers`,
  ) ||
  modulePath === `${libraryRoot}/src/index.ts` ||
  [
    "zod",
    "valibot",
    "react",
    "ai",
    "@ai-sdk",
    "@flue",
    "@hashintel/ds-components",
    "@hashintel/ds-helpers",
  ].some((name) => isPackage(modulePath, name));

const isInternalSpecifier = (modulePath: string): boolean =>
  modulePath.startsWith(".") ||
  modulePath === "@hashintel/brunch-agent" ||
  modulePath.startsWith("@hashintel/brunch-agent/") ||
  modulePath.startsWith("@apps/");

const violationsFrom = (edges: readonly ImportEdge[]): string[] =>
  edges.flatMap((edge) => {
    const reasons: string[] = [];

    if (edge.source.startsWith("libs/") && someTarget(edge, isAppModule)) {
      reasons.push("library imports application");
    }
    if (
      edge.source.startsWith(`${appRoot}/`) &&
      someTarget(
        edge,
        (target) =>
          target.startsWith("apps/petrinaut-website/") ||
          target.startsWith("@apps/petrinaut-website"),
      )
    ) {
      reasons.push("Brunch app imports Petrinaut website source");
    }
    if (
      edge.source.startsWith(`${libraryRoot}/`) &&
      someTarget(edge, isFlueRuntime)
    ) {
      reasons.push("browser-safe library imports the Flue runtime");
    }
    if (
      edge.source.startsWith(questionKindsRoot) &&
      someTarget(edge, isOutsideQuestionKinds)
    ) {
      reasons.push("question-kinds domain imports UI, wire or framework code");
    }
    if (isSourceModule(edge.source) && someTarget(edge, isTestModule)) {
      reasons.push("production source imports test code");
    }
    if (
      edge.dependency.couldNotResolve &&
      isInternalSpecifier(edge.dependency.module)
    ) {
      reasons.push("internal import could not be resolved");
    }
    if (
      edge.dependency.module.startsWith(`${libraryManifest.name}/`) &&
      edge.dependency.module
        .slice(libraryManifest.name.length + 1)
        .split("/")
        .some((segment) => segment === "" || segment === "..")
    ) {
      // The alias can resolve a malformed package subpath to a real file.
      reasons.push("package specifier has an empty or '..' segment");
    }

    return reasons.map((reason) => `${reason}: ${describeEdge(edge)}`);
  });

const cruiseModules = async (): Promise<readonly IModule[]> => {
  const result = await cruise(
    sourceRoots,
    {
      baseDir: repoRoot,
      doNotFollow: "node_modules",
      moduleSystems: ["es6"],
      tsPreCompilationDeps: true,
    },
    {
      alias: packageAliases,
      conditionNames: ["types", "import", "default"],
      extensions: [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs"],
    },
    { tsConfig: extractTSConfig(`${repoRoot}/${appRoot}/tsconfig.json`) },
  );

  if (typeof result.output === "string") {
    throw new TypeError("dependency-cruiser returned formatted output");
  }

  return (result.output as ICruiseResult).modules;
};
// The segment rule judges only the specifier, whatever it resolved to.
const badSegment = "package specifier has an empty or '..' segment";
test.each([
  ["agent/hash-guidance/skills/eliciting/../modelling/SKILL.md", [badSegment]],
  ["agent/hash-guidance/skills//modelling/SKILL.md", [badSegment]],
  ["server/http/", [badSegment]],
  ["agent/hash-guidance/skills/modelling/SKILL.md", []],
])(
  "classifies the package specifier '%s' by its segments",
  (subpath, rules) => {
    const violations = violationsFrom([
      importEdge(
        `${appRoot}/src/app.ts`,
        `${libraryManifest.name}/${subpath}`,
        `${libraryRoot}/src/server/guidance/hash/skills/modelling/SKILL.md`,
      ),
    ]);
    expect(violations.map((violation) => violation.split(":")[0])).toEqual(
      rules,
    );
  },
);

let cruisePass: Promise<readonly IModule[]> | undefined;

/** One dependency-cruiser pass, shared by every suite that reads the live graph. */
const cruisedModules = (): Promise<readonly IModule[]> => {
  cruisePass ??= cruiseModules();
  return cruisePass;
};

const librarySourceRoot = `${libraryRoot}/src/`;

type LibraryLayer =
  | "contracts"
  | "server"
  | "headless client"
  | "UI"
  | "document"
  | "test support"
  | "unclassified";

interface LibraryModule {
  readonly layer: LibraryLayer;
  /** The folder a module belongs to inside its layer, or `entry` for the layer's entry point. */
  readonly owner?: string;
}

/**
 * The runtime layer of a module in the library's `src/`, or `undefined` for a
 * module outside it.
 */
const libraryModuleOf = (modulePath: string): LibraryModule | undefined => {
  if (!modulePath.startsWith(librarySourceRoot)) {
    return undefined;
  }
  const path = modulePath.slice(librarySourceRoot.length);

  if (
    ["testing", "fixtures", "__snapshots__"].some(
      (folder) => path.startsWith(`${folder}/`) || path.includes(`/${folder}/`),
    ) ||
    /\.(?:test|stories)\.[cm]?[jt]sx?$/.test(path)
  ) {
    return { layer: "test support" };
  }
  if (path === "index.ts" || path.startsWith("contracts/")) {
    return { layer: "contracts" };
  }
  // The server's own documents, such as its guidance skills, are server code.
  if (path === "server.ts" || path.startsWith("server/")) {
    return { layer: "server" };
  }
  if (path.endsWith(".md")) {
    return { layer: "document" };
  }
  if (path === "ui.ts") {
    return { layer: "UI", owner: "entry" };
  }
  const uiOwner = /^client\/ui\/([^/.]+)/.exec(path)?.[1];
  if (uiOwner !== undefined) {
    return { layer: "UI", owner: uiOwner };
  }
  const clientOwner =
    /^client\/(session|flue|legacy-use-chat|thread|tools|hosts|voice)\//.exec(
      path,
    )?.[1];
  if (clientOwner !== undefined || path === "client.ts") {
    return { layer: "headless client", owner: clientOwner ?? "entry" };
  }
  return { layer: "unclassified" };
};

type ProductionLayer = Exclude<
  LibraryLayer,
  "document" | "test support" | "unclassified"
>;

const layersReachableFrom: Readonly<
  Record<ProductionLayer, readonly LibraryLayer[]>
> = {
  contracts: ["contracts"],
  server: ["contracts", "server"],
  "headless client": ["contracts", "headless client", "document"],
  UI: ["contracts", "headless client", "UI", "document"],
};

/**
 * UI modules the headless client may still import types from, outside its
 * entry point, until those types move into the headless client or contracts.
 * The library's oxlint configuration admits the same modules.
 */
const uiTypesBorrowedByHeadlessClient: ReadonlySet<string> = new Set(
  [
    "client/ui/panel/panel.tsx",
    "client/ui/panel/ai-assistant-composer-control.ts",
    "client/ui/panel/petrinaut.ts",
    "client/ui/panel/types.ts",
    "client/ui/panel/use-brunch-assistant.tsx",
    "client/ui/panel/use-brunch-assistant/use-immutable-replay-baseline.ts",
    "client/ui/cards/brunch-mutation-approval.tsx",
  ].map((path) => `${librarySourceRoot}${path}`),
);

const isBorrowedUiType = (edge: ImportEdge, source: LibraryModule): boolean =>
  source.layer === "headless client" &&
  source.owner !== "entry" &&
  edge.dependency.dependencyTypes.includes("type-only") &&
  uiTypesBorrowedByHeadlessClient.has(edge.dependency.resolved);

const layerViolationsFrom = (edges: readonly ImportEdge[]): string[] =>
  edges.flatMap((edge) => {
    const source = libraryModuleOf(edge.source);
    const target = libraryModuleOf(edge.dependency.resolved);
    if (source === undefined || target === undefined) {
      return [];
    }

    const reason = (() => {
      if (source.layer === "unclassified" || target.layer === "unclassified") {
        return "library module outside every layer";
      }
      if (source.layer === "test support" || source.layer === "document") {
        return undefined;
      }
      if (target.layer === "test support") {
        return "production source imports test support";
      }
      if (
        !layersReachableFrom[source.layer].includes(target.layer) &&
        !isBorrowedUiType(edge, source)
      ) {
        return `${source.layer} imports ${target.layer}`;
      }
      return undefined;
    })();

    return reason === undefined ? [] : [`${reason}: ${describeEdge(edge)}`];
  });

/**
 * An edge between two modules of the library's `src/`, written
 * `source -> target`, or `source -> type target` for a type-only import.
 */
const layerEdge = (witness: string): ImportEdge => {
  const [source = "", written = ""] = witness.split(" -> ");
  const typeOnly = written.startsWith("type ");
  const target = typeOnly ? written.slice("type ".length) : written;

  return importEdge(
    `${librarySourceRoot}${source}`,
    `./${target}`,
    `${librarySourceRoot}${target}`,
    false,
    typeOnly ? ["type-only"] : ["local"],
  );
};

describe("Brunch import direction", () => {
  test.each([
    {
      rule: "library imports application",
      edge: importEdge(
        `${libraryRoot}/src/index.ts`,
        "../../../../apps/brunch-agent/src/db-path.ts",
        `${appRoot}/src/db-path.ts`,
      ),
    },
    {
      rule: "Brunch app imports Petrinaut website source",
      edge: importEdge(
        `${appRoot}/src/app.ts`,
        "../../petrinaut-website/src/voice-diagnostics.ts",
        "apps/petrinaut-website/src/voice-diagnostics.ts",
      ),
    },
    {
      rule: "browser-safe library imports the Flue runtime",
      edge: importEdge(
        `${libraryRoot}/src/contracts/conversation/ledger.ts`,
        "@flue/runtime",
        "node_modules/@flue/runtime/dist/index.mjs",
      ),
    },
    {
      rule: "production source imports test code",
      edge: importEdge(
        `${libraryRoot}/src/index.ts`,
        "../test/client-tools.test.ts",
        `${libraryRoot}/test/client-tools.test.ts`,
      ),
    },
    {
      rule: "internal import could not be resolved",
      edge: importEdge(
        `${appRoot}/src/app.ts`,
        "@apps/missing",
        "@apps/missing",
        true,
      ),
    },
    ...(
      [
        ["zod", "node_modules/zod/index.js"],
        ["valibot", "node_modules/valibot/dist/index.js"],
        ["react", "node_modules/react/index.js"],
        ["ai", "node_modules/ai/dist/index.mjs"],
        ["@ai-sdk/react", "node_modules/@ai-sdk/react/dist/index.mjs"],
        [
          "@hashintel/ds-components",
          "libs/@hashintel/ds-components/dist/main.js",
        ],
        ["../../../index", `${libraryRoot}/src/index.ts`],
        [
          "../offer-answers",
          `${libraryRoot}/src/contracts/conversation/offer-answers.ts`,
        ],
        [
          "../../../client/ui/panel/panel",
          `${libraryRoot}/src/client/ui/panel/panel.tsx`,
        ],
      ] satisfies [string, string][]
    ).map(([module, resolved]) => ({
      rule: "question-kinds domain imports UI, wire or framework code",
      edge: importEdge(`${questionKindsRoot}kinds.ts`, module, resolved),
    })),
  ])("classifies '$rule' ($edge.dependency.module)", ({ edge, rule }) => {
    expect(violationsFrom([edge])).toEqual([
      expect.stringContaining(`${rule}:`),
    ]);
  });

  test("classifies the question-kinds domain importing Flue under both rules", () => {
    expect(
      violationsFrom([
        importEdge(
          `${questionKindsRoot}answers.ts`,
          "@flue/runtime",
          "node_modules/@flue/runtime/dist/index.mjs",
        ),
      ]),
    ).toEqual([
      expect.stringContaining("browser-safe library imports the Flue runtime:"),
      expect.stringContaining(
        "question-kinds domain imports UI, wire or framework code:",
      ),
    ]);
  });

  test("keeps production imports inside the declared topology", async () => {
    const edges = importEdgesFrom(await cruisedModules());
    expect(violationsFrom(edges)).toEqual([]);
  });
});

describe("Brunch library layers", () => {
  test("classifies test-support folders and suffixes without matching lookalikes", () => {
    for (const target of [
      "testing/match-media.ts",
      "client/thread/testing/fixed-thread.ts",
      "contracts/fixtures/sample.ts",
      "client/ui/chat/__snapshots__/thread.ts",
      "contracts/naming.test.ts",
      "client/ui/chat/thread.stories.tsx",
      "contracts/naming.test.mts",
    ]) {
      expect(
        layerViolationsFrom([layerEdge(`client/session/a.ts -> ${target}`)]),
      ).toEqual([
        expect.stringContaining("production source imports test support:"),
      ]);
    }

    for (const target of [
      "contracts/testing-notes.ts",
      "contracts/contest.ts",
    ]) {
      expect(
        layerViolationsFrom([layerEdge(`client/session/a.ts -> ${target}`)]),
      ).toEqual([]);
    }

    expect(
      layerViolationsFrom([layerEdge("client/session/a.ts -> a.test.ts.bak")]),
    ).toEqual([expect.stringContaining("library module outside every layer:")]);
  });

  test.each([
    ["contracts imports headless client", "contracts/naming.ts -> client.ts"],
    ["contracts imports UI", "index.ts -> ui.ts"],
    [
      "contracts imports server",
      "contracts/hosts/petrinaut/basis/net-view.ts -> server/http.ts",
    ],
    [
      "contracts imports server",
      "contracts/hosts/petrinaut/basis.ts -> server/guidance/hash.ts",
    ],
    [
      "server imports headless client",
      "server/voice/a.ts -> client/voice/b.ts",
    ],
    ["server imports UI", "server.ts -> client/ui/panel/a.tsx"],
    [
      "headless client imports server",
      "client/voice/a.ts -> server/voice/b.ts",
    ],
    ["headless client imports server", "client/session/a.ts -> server/http.ts"],
    [
      "headless client imports server",
      "client/session/a.ts -> server/guidance/hash/skills/eliciting/SKILL.md",
    ],
    ["UI imports server", "client/ui/voice/a.tsx -> server.ts"],
    ["UI imports server", "client/ui/panel/a.tsx -> server/http.ts"],
    [
      "UI imports server",
      "client/ui/chat/thread.tsx -> server/guidance/hash/skills/eliciting/SKILL.md",
    ],
    [
      "headless client imports UI",
      "client/session/a.ts -> client/ui/panel/types.ts",
    ],
    [
      "headless client imports UI",
      "client.ts -> type client/ui/panel/types.ts",
    ],
    [
      "headless client imports UI",
      "client/session/a.ts -> type client/ui/ledger/pane.tsx",
    ],
    [
      "production source imports test support",
      "client/ui/panel/a.tsx -> testing/match-media.ts",
    ],
    ["library module outside every layer", "client/ui/a.tsx -> shared/a.ts"],
  ])("refuses '%s' (%s)", (rule, witness) => {
    expect(layerViolationsFrom([layerEdge(witness)])).toEqual([
      expect.stringContaining(`${rule}:`),
    ]);
  });

  test.each([
    "contracts/hosts/petrinaut/a.ts -> contracts/hosts/petrinaut/interview-budget.ts",
    "contracts/hosts/petrinaut/a.ts -> contracts/hosts/petrinaut/basis.ts",
    "server/voice/a.ts -> contracts/voice/b.ts",
    "server/guidance/hash.ts -> server/guidance/hash/skills/eliciting/SKILL.md",
    "client/session/a.ts -> index.ts",
    "client/hosts/petrinaut/user-guide.ts -> client/hosts/petrinaut/user-guide.md",
    "client/session/a.ts -> type client/ui/panel/types.ts",
    "ui.ts -> client/ui/panel/a.tsx",
    "contracts/hosts/petrinaut/recorded-net-changes-revision.test.ts -> client/hosts/petrinaut/document-revision.ts",
  ])("admits %s", (witness) => {
    expect(layerViolationsFrom([layerEdge(witness)])).toEqual([]);
  });

  test("keeps the library's layers in order", async () => {
    const modules = await cruisedModules();
    expect(layerViolationsFrom(importEdgesFrom(modules))).toEqual([]);

    expect(
      libraryModuleOf(
        `${librarySourceRoot}client/hosts/petrinaut/user-guide.md`,
      ),
    ).toEqual({ layer: "document" });
    expect(
      libraryModuleOf(
        `${librarySourceRoot}server/guidance/hash/skills/eliciting/SKILL.md`,
      ),
    ).toEqual({ layer: "server" });

    const layersSeen = new Set(
      modules.flatMap((module) => {
        const libraryModule = libraryModuleOf(module.source);
        return libraryModule === undefined
          ? []
          : [`${libraryModule.layer}/${libraryModule.owner ?? ""}`];
      }),
    );
    const sawLayer = (layer: LibraryLayer, owned: boolean): boolean =>
      [...layersSeen].some((seen) =>
        owned
          ? seen.startsWith(`${layer}/`) && seen !== `${layer}/`
          : seen === `${layer}/`,
      );

    expect({
      contracts: sawLayer("contracts", false),
      server: sawLayer("server", false),
      "headless client": sawLayer("headless client", true),
      UI: sawLayer("UI", true),
      document: sawLayer("document", false),
      "test support": sawLayer("test support", false),
    }).toEqual({
      contracts: true,
      server: true,
      "headless client": true,
      UI: true,
      document: true,
      "test support": true,
    });
  });
});
