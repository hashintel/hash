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
const questionKindsRoot = `${libraryRoot}/src/conversation/question-kinds/`;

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
    "couldNotResolve" | "module" | "resolved"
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
): ImportEdge => ({
  source,
  dependency: { couldNotResolve, module, resolved },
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
  modulePath.startsWith(`${libraryRoot}/src/ui/`) ||
  modulePath.startsWith(`${libraryRoot}/src/ui.ts`) ||
  modulePath.startsWith(`${libraryRoot}/src/conversation/offer-answers`) ||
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
        `${libraryRoot}/src/ledger.ts`,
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
        ["../../index", `${libraryRoot}/src/index.ts`],
        [
          "../offer-answers",
          `${libraryRoot}/src/conversation/offer-answers.ts`,
        ],
        [
          "../../ui/chat/ai-assistant-panel",
          `${libraryRoot}/src/ui/chat/ai-assistant-panel.tsx`,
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
    const edges = importEdgesFrom(await cruiseModules());
    expect(violationsFrom(edges)).toEqual([]);
  });
});
