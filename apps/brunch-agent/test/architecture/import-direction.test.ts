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

/** Packages the standalone chat never imports: it reads assistant-ui state and its props. */
const standaloneChatForbiddenPackages = [
  "ai",
  "@ai-sdk",
  "@flue",
  "@local",
  "@hashintel/petrinaut",
];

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
      isStandaloneChat(libraryModuleOf(edge.source)) &&
      someTarget(edge, (target) =>
        standaloneChatForbiddenPackages.some((name) => isPackage(target, name)),
      )
    ) {
      reasons.push(
        "standalone chat imports the AI SDK, Flue, @local packages or the editor",
      );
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

const librarySource = `${libraryRoot}/src/`;

type LibraryLayer = "contracts" | "server" | "headless client" | "UI";

interface LibraryModule {
  readonly layer: LibraryLayer | "document" | "test support" | "unclassified";
  /** The folder directly under `src/client/` or `src/client/ui/`, or `entry`. */
  readonly owner?: string;
}

/**
 * Where a module under the library's `src/` sits. Tests, stories, fixtures and
 * the test helpers are test support, not part of a layer; a Markdown file is a
 * document (the published guide, read with `?raw`).
 */
const libraryModuleOf = (modulePath: string): LibraryModule | undefined => {
  if (!modulePath.startsWith(librarySource)) {
    return undefined;
  }
  const path = modulePath.slice(librarySource.length);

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
  if (path === "client.ts" || clientOwner !== undefined) {
    return { layer: "headless client", owner: clientOwner ?? "entry" };
  }

  return { layer: "unclassified" };
};

/**
 * A production module held to the standalone chat's import limits, not its
 * tests or stories: the chat itself (`client/ui/chat/`) and `client/ui/shared/`,
 * which the chat imports and so brings in whatever it imports.
 */
const isStandaloneChat = (module: LibraryModule | undefined): boolean =>
  module?.layer === "UI" &&
  (module.owner === "chat" || module.owner === "shared");

const layersReachableFrom: Readonly<
  Record<LibraryLayer, readonly LibraryModule["layer"][]>
> = {
  contracts: ["contracts"],
  server: ["contracts", "server"],
  "headless client": ["contracts", "headless client", "document"],
  UI: ["contracts", "headless client", "UI", "document"],
};

/**
 * The library's layers, read from resolved imports, type-only ones included,
 * whether written as a relative path or through one of the package's own
 * entries. The panel composes the rest of the UI, so nothing else in the UI
 * imports it or the `./ui` entry that exports it; the standalone chat imports
 * no UI outside its own folder and `client/ui/shared/`, so neither the cards
 * nor the editor, through its host or its UI adapter; `client/ui/shared/` keeps
 * the same limits and imports no UI outside its own folder, the chat included;
 * and the cards never import the chat's thread.
 */
const layerViolationsFrom = (edges: readonly ImportEdge[]): string[] =>
  edges.flatMap((edge) => {
    const source = libraryModuleOf(edge.source);
    const target = libraryModuleOf(edge.dependency.resolved);
    if (source === undefined || target === undefined) {
      return [];
    }

    const reasons: string[] = [];
    if (source.layer === "unclassified" || target.layer === "unclassified") {
      reasons.push("library module outside every layer");
    } else if (source.layer === "test support" || source.layer === "document") {
      return [];
    } else if (target.layer === "test support") {
      reasons.push("production source imports test support");
    } else if (!layersReachableFrom[source.layer].includes(target.layer)) {
      reasons.push(`${source.layer} imports ${target.layer}`);
    } else if (source.layer === "UI" && target.layer === "UI") {
      if (
        (target.owner === "panel" || target.owner === "entry") &&
        source.owner !== "panel" &&
        source.owner !== "entry"
      ) {
        reasons.push("UI below the panel imports the panel or ./ui");
      }
      if (
        isStandaloneChat(source) &&
        (target.owner === "cards" || target.owner === "editor-api")
      ) {
        reasons.push("standalone chat imports the cards or the editor API");
      } else if (
        isStandaloneChat(source) &&
        target.owner === "thread-runtime"
      ) {
        reasons.push("standalone chat imports the thread runtime provider");
      } else if (
        isStandaloneChat(source) &&
        target.owner !== source.owner &&
        target.owner !== "shared" &&
        target.owner !== "panel" &&
        target.owner !== "entry"
      ) {
        reasons.push("standalone chat imports UI outside client/ui/shared");
      }
      if (
        source.owner === "cards" &&
        /^client\/ui\/chat\/thread([./]|$)/.test(
          edge.dependency.resolved.slice(librarySource.length),
        )
      ) {
        reasons.push("the cards import the chat's thread");
      }
    }
    if (isStandaloneChat(source) && target.layer === "headless client") {
      if (target.owner === "hosts") {
        reasons.push("standalone chat imports the editor host");
      } else if (
        !edge.dependency.dependencyTypes.includes("type-only") &&
        edge.dependency.resolved !== `${librarySource}client/thread/reading.ts`
      ) {
        reasons.push(
          "standalone chat imports headless client values outside thread/reading",
        );
      }
    }

    return reasons.map((reason) => `${reason}: ${describeEdge(edge)}`);
  });

/**
 * An edge between two files under the library's `src/`, written
 * `source -> target`; `source -> type target` for a type-only import.
 */
const layerEdge = (witness: string): ImportEdge => {
  const [source = "", written = ""] = witness.split(" -> ");
  const typeOnly = written.startsWith("type ");
  const resolved = typeOnly ? written.slice("type ".length) : written;
  return importEdge(
    `${librarySource}${source}`,
    resolved,
    `${librarySource}${resolved}`,
    false,
    typeOnly ? ["type-only"] : [],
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

  test.each([
    ["markdown.tsx", "ai", "node_modules/ai/dist/index.mjs"],
    [
      "thread/a.tsx",
      "@ai-sdk/react",
      "node_modules/@ai-sdk/react/dist/index.mjs",
    ],
    ["composer.tsx", "@flue/sdk", "node_modules/@flue/sdk/dist/index.mjs"],
    [
      "markdown/a.tsx",
      "@local/flue-aisdk-transport",
      "libs/@local/flue-aisdk-transport/src/index.ts",
    ],
    [
      "thread.tsx",
      "@hashintel/petrinaut/ui",
      "libs/@hashintel/petrinaut/dist/ui.js",
    ],
  ])("refuses standalone chat %s importing %s", (source, module, resolved) => {
    expect(
      violationsFrom([
        importEdge(
          `${libraryRoot}/src/client/ui/chat/${source}`,
          module,
          resolved,
        ),
      ]),
    ).toEqual([
      expect.stringContaining(
        "standalone chat imports the AI SDK, Flue, @local packages or the editor:",
      ),
    ]);
  });

  test.each([
    ["ai", "node_modules/ai/dist/index.mjs"],
    ["@hashintel/petrinaut", "libs/@hashintel/petrinaut/dist/main.js"],
  ])("refuses client/ui/shared importing %s", (module, resolved) => {
    expect(
      violationsFrom([
        importEdge(
          `${libraryRoot}/src/client/ui/shared/thread-extras.ts`,
          module,
          resolved,
        ),
      ]),
    ).toEqual([
      expect.stringContaining(
        "standalone chat imports the AI SDK, Flue, @local packages or the editor:",
      ),
    ]);
  });

  test.each([
    [
      "client/ui/chat/markdown.test.tsx",
      "ai",
      "node_modules/ai/dist/index.mjs",
    ],
    [
      "client/ui/chat/thread.tsx",
      "@assistant-ui/react",
      "node_modules/@assistant-ui/react/dist/index.js",
    ],
    [
      "client/ui/chat/thread.tsx",
      "@hashintel/petrinaut-core",
      "libs/@hashintel/petrinaut-core/dist/index.js",
    ],
    ["client/ui/panel/a.tsx", "ai", "node_modules/ai/dist/index.mjs"],
  ])("admits %s importing %s", (source, module, resolved) => {
    expect(
      violationsFrom([
        importEdge(`${libraryRoot}/src/${source}`, module, resolved),
      ]),
    ).toEqual([]);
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
      "headless client imports UI",
      "client/session/a.ts -> client/ui/panel/types.ts",
    ],
    ["headless client imports UI", "client/hosts/petrinaut/a.ts -> ui.ts"],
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
      "production source imports test support",
      "client/ui/panel/a.tsx -> testing/match-media.ts",
    ],
    [
      "production source imports test support",
      "client/ui/chat/thread.tsx -> client/thread/testing/fixed-thread.ts",
    ],
    [
      "UI below the panel imports the panel or ./ui",
      "client/ui/cards/a.tsx -> client/ui/panel/editor-api-plugin.tsx",
    ],
    [
      "UI below the panel imports the panel or ./ui",
      "client/ui/thread-runtime.tsx -> client/ui/panel/petrinaut.ts",
    ],
    [
      "UI below the panel imports the panel or ./ui",
      "client/ui/editor-api.tsx -> client/ui/panel/a.tsx",
    ],
    [
      "UI below the panel imports the panel or ./ui",
      "client/ui/ledger/a.tsx -> ui.ts",
    ],
    [
      "standalone chat imports the cards or the editor API",
      "client/ui/chat/markdown.tsx -> client/ui/cards/a.tsx",
    ],
    [
      "standalone chat imports the cards or the editor API",
      "client/ui/chat/thread/a.tsx -> client/ui/editor-api.tsx",
    ],
    [
      "standalone chat imports the editor host",
      "client/ui/chat/thread/a.tsx -> client/hosts/petrinaut/a.ts",
    ],
    [
      "standalone chat imports the editor host",
      "client/ui/chat/composer.tsx -> type client/hosts/petrinaut/composer-control.ts",
    ],
    [
      "standalone chat imports the thread runtime provider",
      "client/ui/chat/thread.tsx -> client/ui/thread-runtime.tsx",
    ],
    [
      "standalone chat imports the thread runtime provider",
      "client/ui/chat/thread/a.tsx -> type client/ui/thread-runtime.tsx",
    ],
    [
      "standalone chat imports headless client values outside thread/reading",
      "client/ui/chat/thread/a.tsx -> client/thread/view.ts",
    ],
    [
      "standalone chat imports headless client values outside thread/reading",
      "client/ui/chat/thread.tsx -> client/thread/to-thread-messages.ts",
    ],
    [
      "standalone chat imports headless client values outside thread/reading",
      "client/ui/chat/composer/a/b.tsx -> client/session/store.ts",
    ],
    [
      "standalone chat imports headless client values outside thread/reading",
      "client/ui/chat/markdown.tsx -> client.ts",
    ],
    [
      "standalone chat imports UI outside client/ui/shared",
      "client/ui/chat/composer.tsx -> client/ui/voice/use-conversation-words.ts",
    ],
    [
      "standalone chat imports UI outside client/ui/shared",
      "client/ui/chat/thread/a.tsx -> type client/ui/ledger/a.tsx",
    ],
    [
      "standalone chat imports the cards or the editor API",
      "client/ui/shared/a.ts -> client/ui/cards/a.tsx",
    ],
    [
      "standalone chat imports the cards or the editor API",
      "client/ui/shared/a.ts -> client/ui/editor-api.tsx",
    ],
    [
      "standalone chat imports the thread runtime provider",
      "client/ui/shared/a.ts -> client/ui/thread-runtime.tsx",
    ],
    [
      "standalone chat imports UI outside client/ui/shared",
      "client/ui/shared/a.ts -> client/ui/chat/thread.tsx",
    ],
    [
      "standalone chat imports the editor host",
      "client/ui/shared/a.ts -> type client/hosts/petrinaut/a.ts",
    ],
    [
      "standalone chat imports headless client values outside thread/reading",
      "client/ui/shared/a.ts -> client/thread/view.ts",
    ],
    [
      "UI below the panel imports the panel or ./ui",
      "client/ui/cards/a.tsx -> type client/ui/panel/a.ts",
    ],
    [
      "the cards import the chat's thread",
      "client/ui/cards/a.tsx -> client/ui/chat/thread/work.tsx",
    ],
    [
      "the cards import the chat's thread",
      "client/ui/cards/a/b.tsx -> type client/ui/chat/thread.tsx",
    ],
    [
      "headless client imports UI",
      "client.ts -> type client/ui/shared/thread-extras.ts",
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
    "client/ui/cards/a.tsx -> client/hosts/petrinaut/a.ts",
    "client/ui/cards/a.tsx -> client/ui/editor-api.tsx",
    "client/ui/panel/a.tsx -> client/ui/cards/a.tsx",
    "client/ui/chat/thread/a.tsx -> client/thread/reading.ts",
    "client/ui/chat/composer.tsx -> client/ui/shared/thread-extras.ts",
    "client/ui/chat/thread/a.tsx -> client/ui/shared/fold-trigger.ts",
    "client/ui/cards/a.tsx -> client/ui/shared/message-status.ts",
    "client/ui/shared/a.ts -> client/ui/shared/b.ts",
    "client/ui/shared/a.ts -> client/thread/reading.ts",
    "client/ui/chat/thread/a.tsx -> type client/thread/view.ts",
    "client/ui/chat/thread.tsx -> type client/thread/to-thread-messages.ts",
    "client/ui/chat/thread.test.tsx -> client/ui/thread-runtime.tsx",
    "client/ui/panel/a.tsx -> client/ui/thread-runtime.tsx",
    "client/ui/panel/a.tsx -> client/thread/to-thread-messages.ts",
    "ui.ts -> client/ui/panel/a.tsx",
    "client/ui/cards/a.test.tsx -> client/ui/panel/a.tsx",
    "client/ui/chat/thread.stories.tsx -> client/thread/testing/fixed-thread.ts",
    "contracts/hosts/petrinaut/recorded-net-changes-revision.test.ts -> client/hosts/petrinaut/document-revision.ts",
  ])("admits %s", (witness) => {
    expect(layerViolationsFrom([layerEdge(witness)])).toEqual([]);
  });

  test("keeps the library's layers in order", async () => {
    const modules = await cruisedModules();
    const edges = importEdgesFrom(modules);
    const placed = new Set(
      modules.flatMap(({ source }) => {
        const module = libraryModuleOf(source);
        return module === undefined
          ? []
          : [`${module.layer}/${module.owner ?? ""}`];
      }),
    );
    // The graph reaches every layer and UI owner, and a `.tsx` module counts as UI.
    expect([...placed]).toEqual(
      expect.arrayContaining([
        "contracts/",
        "server/",
        "headless client/session",
        "headless client/flue",
        "headless client/legacy-use-chat",
        "headless client/thread",
        "headless client/hosts",
        "UI/entry",
        ...[
          "panel",
          "cards",
          "thread-runtime",
          "chat",
          "ledger",
          "voice",
          "shared",
        ].map((owner) => `UI/${owner}`),
        "document/",
        "test support/",
      ]),
    );
    const panel = `${librarySource}client/ui/panel/panel.tsx`;
    expect(modules.map(({ source }) => source)).toContain(panel);
    expect(libraryModuleOf(panel)).toEqual({ layer: "UI", owner: "panel" });
    // A contracts test that reads the headless client is test support, not a contract module.
    const contractsTest = `${librarySource}contracts/hosts/petrinaut/recorded-net-changes-revision.test.ts`;
    expect(modules.map(({ source }) => source)).toContain(contractsTest);
    expect(libraryModuleOf(contractsTest)).toEqual({ layer: "test support" });
    // Resolved imports include type-only ones, the package's own name and the guide's `?raw` read.
    const typeOnlySelfImport = edges.find(
      ({ source, dependency }) =>
        libraryModuleOf(source)?.layer === "headless client" &&
        dependency.module === "@hashintel/brunch-agent" &&
        dependency.dependencyTypes.includes("type-only"),
    );
    expect(typeOnlySelfImport?.dependency.resolved).toBe(
      `${librarySource}index.ts`,
    );
    const guide = edges.find(
      ({ source, dependency }) =>
        source === `${librarySource}client/hosts/petrinaut/user-guide.ts` &&
        dependency.module.endsWith(".md?raw"),
    );
    expect(libraryModuleOf(guide?.dependency.resolved ?? "")).toEqual({
      layer: "document",
    });
    expect(
      libraryModuleOf(
        `${librarySource}server/guidance/hash/skills/eliciting/SKILL.md`,
      ),
    ).toEqual({
      layer: "server",
    });
    expect(layerViolationsFrom(edges)).toEqual([]);
  });
});
