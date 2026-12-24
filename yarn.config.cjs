/**
 * @typedef {import('@yarnpkg/types').Yarn.Constraints.Context} Context
 * @typedef {import('@yarnpkg/types').Yarn.Constraints.Dependency} Dependency
 */
const { execFileSync } = require("node:child_process");

/**
 * `@yarnpkg/types` provides types only: `defineConfig` is the identity function
 * at runtime. It is absent from disk whenever an install skips the link step,
 * as `--mode=update-lockfile` does, so the constraints below load without it.
 *
 * @type {typeof import('@yarnpkg/types').defineConfig}
 */
let defineConfig;
try {
  ({ defineConfig } = require(`@yarnpkg/types`));
} catch {
  defineConfig = (config) => config;
}

const enforcedDevDependencies = {
  waitOn: { commands: ["wait-on"], ident: "wait-on" },
  rimraf: { commands: ["rimraf"], ident: "rimraf" },
  eslint: { commands: ["eslint"], ident: "eslint" },
  typescript: { commands: ["tsc", "ts-node"], ident: "typescript" },
  crossEnv: { commands: ["cross-env"], ident: "cross-env" },
};

const ignoredDependencies = [
  "@sentry/webpack-plugin",
  // Petrinaut uses Storybook 10
  "storybook",
  "@storybook/react-vite",
  "@dnd-kit/sortable",
  "@babel/core",
];
const ignoredWorkspaces = [];

const allowedGitDependencies = [];

const brunchAgentCore = "@hashintel/brunch-agent";
const brunchAgentTransportPrefix = `${brunchAgentCore}-transport-`;
const brunchSubstrateScopes = ["@earendil-works/", "@flue/"];

/**
 * Lifecycle scripts which Yarn runs as part of `yarn install`.
 */
const bannedInstallScripts = [
  "preinstall",
  "install",
  "postinstall",
  "prepare",
];

const catalog = JSON.parse(
  execFileSync("yarn", ["config", "get", "catalog", "--json"], {
    cwd: __dirname,
    encoding: "utf8",
  }),
);

/**
 * Whether a range selects a named catalog, such as `catalog:beta`, which a
 * workspace opts into for a version other than the default catalog's.
 *
 * @param {string} range
 */
const isNamedCatalogRange = (range) => /^catalog:./.test(range);

/**
 * The one dependency allowed a version the rest of the project does not
 * share: `@apps/hash-agent` runs its own Pi Durable runtime, which needs the
 * `@earendil-works/pi-ai` release it was built against, while every other
 * workspace stays on the patched release the root resolutions pin.
 *
 * @param {Dependency} dependency
 */
const isHashAgentPiAi = (dependency) =>
  dependency.workspace.ident === "@apps/hash-agent" &&
  dependency.ident === "@earendil-works/pi-ai" &&
  dependency.range === "1.10.0";

/**
 * Whether to ignore a dependency for consistency checks (version alignment).
 * Skips peerDependencies entirely (they may legitimately differ), and
 * dependencies on a named catalog.
 *
 * @param {Dependency} dependency
 */
const shouldIgnoreDependencyForConsistency = (dependency) =>
  ignoredDependencies.includes(dependency.ident) ||
  ignoredWorkspaces.includes(dependency.workspace.ident) ||
  isHashAgentPiAi(dependency) ||
  (dependency.ident in catalog && dependency.range !== "catalog:") ||
  dependency.type === "peerDependencies";

/**
 * Whether to ignore a dependency for protocol enforcement.
 * Does NOT skip peerDependencies — workspace peers must also use workspace:*.
 *
 * @param {Dependency} dependency
 */
const shouldIgnoreDependencyForProtocol = (dependency) =>
  ignoredDependencies.includes(dependency.ident) ||
  ignoredWorkspaces.includes(dependency.workspace.ident);

/**
 * Enforces consistent dependency versions across all workspaces in the project.
 *
 * This rule ensures that all workspaces use the same version of a given dependency.
 *
 * @param {Context} context - The Yarn constraint context.
 */
function enforceConsistentDependenciesAcrossTheProject({ Yarn }) {
  const workspaceIdents = new Set(
    Yarn.workspaces().map((workspace) => workspace.ident),
  );

  for (const dependency of Yarn.dependencies()) {
    if (shouldIgnoreDependencyForConsistency(dependency)) {
      continue;
    }

    // Skip workspace dependencies; enforceProtocols handles them via workspace:*
    if (workspaceIdents.has(dependency.ident)) {
      continue;
    }

    for (const otherDependency of Yarn.dependencies({
      ident: dependency.ident,
    })) {
      if (shouldIgnoreDependencyForConsistency(otherDependency)) {
        continue;
      }

      dependency.update(otherDependency.range);
    }
  }
}

/**
 * Enforces no dual-type dependencies across workspaces.
 *
 * This function ensures that a dependency is not listed in both "dependencies"
 * and "devDependencies" for any workspace. If a dependency is found in both,
 * it removes it from "dependencies", keeping it only in "devDependencies".
 *
 * @param {Context} context - The Yarn constraint context.
 */
function enforceNoDualTypeDependencies({ Yarn }) {
  for (const devDependency of Yarn.dependencies({ type: "devDependencies" })) {
    devDependency.workspace.unset(`dependency.${devDependency.ident}`);
  }
}

/**
 * Enforce that the package protocols are correct.
 *
 * @param {Context} context
 */
function enforceProtocols({ Yarn }) {
  const workspaces = Yarn.workspaces();

  for (const dependency of Yarn.dependencies()) {
    if (shouldIgnoreDependencyForProtocol(dependency)) {
      continue;
    }

    const workspaceDependency = workspaces.find(
      (workspace) => workspace.ident === dependency.ident,
    );

    if (workspaceDependency) {
      const isPublishable = dependency.workspace.manifest.private !== true;
      const expectedRange =
        isPublishable && dependency.type !== "devDependencies"
          ? "workspace:^"
          : "workspace:*";

      dependency.update(expectedRange);
    }

    if (
      dependency.type !== "peerDependencies" &&
      dependency.ident in catalog &&
      !dependency.range.startsWith("catalog:") // we skip updating specific catalog entries
    ) {
      dependency.update("catalog:");
    }

    if (dependency.range.startsWith("file:")) {
      // the file: protocol makes problems when used in conjunction with pnpm mode, portal is the equivalent protocol
      dependency.update(dependency.range.replace("file:", "portal:"));
    }

    if (dependency.range.startsWith("link:")) {
      dependency.error(
        `The link protocol allows for non-packages to be linked and is not allowed, dependency: ${dependency.ident}`,
      );
    }

    if (dependency.range.startsWith("exec:")) {
      dependency.error(
        `The exec protocol allows for arbitrary code execution and is not allowed, dependency: ${dependency.ident}`,
      );
    }

    let shouldCheckIfValidGitDependency = false;

    if (
      dependency.range.startsWith("https://") ||
      dependency.range.startsWith("http://")
    ) {
      // always prefix with the git protocol
      dependency.update(`git:${dependency.range}`);
      shouldCheckIfValidGitDependency = true;
    }

    if (dependency.range.startsWith("ssh://")) {
      // always prefix with the git protocol
      dependency.update(`git:${dependency.range.replace(/^ssh:\/\//, "git:")}`);
      shouldCheckIfValidGitDependency = true;
    }

    if (
      (shouldCheckIfValidGitDependency ||
        dependency.range.startsWith("git:")) &&
      !allowedGitDependencies.includes(dependency.ident)
    ) {
      dependency.error(
        `arbitrary git dependencies are not allowed, dependency: ${dependency.ident}`,
      );
    }

    // patches are only allowed if they are for an `npm:` dpeendenct
    if (dependency.range.startsWith("patch:")) {
      const dependencySpecification = dependency.range.match(/^patch:([^#]+)/);
      if (!dependencySpecification) {
        dependency.error(
          `invalid patch protocol, dependency: ${dependency.ident}`,
        );
        continue;
      }

      // locator is on the right side
      // splitRight at `@`
      const segments = dependencySpecification[1].split("@");
      const last = segments.pop();
      // urldecode the last segment
      const version = decodeURIComponent(last);

      if (!version.startsWith("npm:")) {
        dependency.error(
          `patch protocol is only allowed for npm dependencies, dependency: ${dependency.ident}, patches: ${version}`,
        );
      }
    }
  }
}

/**
 * Enforces proper declaration of dev dependencies.
 *
 * This rule checks if certain tools (like ESLint) are used in any workspace
 * and ensures they're declared in those workspaces, as a dependency or as a
 * dev dependency. A missing one is added as a dev dependency.
 *
 * @param {Context} context - The Yarn constraint context.
 */
function enforceDevDependenciesAreProperlyDeclared({ Yarn }) {
  const dependencies = Object.fromEntries(
    Object.entries(enforcedDevDependencies).map(([key, { ident }]) => [
      key,
      Yarn.dependencies({ ident }).find(
        (dependency) => !isNamedCatalogRange(dependency.range),
      ) ?? null,
    ]),
  );

  for (const workspace of Yarn.workspaces()) {
    /** @type {Record<string, string> | undefined} */
    const scripts = workspace.manifest.scripts;

    if (!scripts) {
      continue;
    }

    const dependsOn = {
      waitOn: false,
      rimraf: false,
      eslint: false,
      typescript: false,
      crossEnv: false,
    };

    for (const script of Object.values(scripts)) {
      for (const [key, { commands }] of Object.entries(
        enforcedDevDependencies,
      )) {
        if (
          workspace.ident === "@local/eslint" &&
          (key === "eslint" || key === "typescript")
        ) {
          continue;
        }

        const scriptSplit = script.split(" ");

        if (commands.some((command) => scriptSplit.includes(command))) {
          dependsOn[key] = true;
        }
      }
    }

    for (const [key, value] of Object.entries(dependsOn)) {
      if (!value) {
        if (!dependencies[key]) {
          // dependency does not exist, so doesn't need to be enforced, as it doesn't exist
          continue;
        }

        workspace.unset(`devDependencies.${dependencies[key].ident}`);
        continue;
      }

      const dependency = dependencies[key];

      if (dependency === null) {
        workspace.error(
          `missing devDependency ${key}, unable to automatically determine the version`,
        );
        continue;
      }

      if (
        workspace.manifest.dependencies?.[dependency.ident] !== undefined ||
        workspace.manifest.devDependencies?.[dependency.ident] !== undefined
      ) {
        continue;
      }

      workspace.set(`devDependencies.${dependency.ident}`, dependency.range);
    }
  }
}

/**
 * Enforces that no workspace declares an install lifecycle script.
 *
 * Install scripts allow for arbitrary code execution on `yarn install` and are
 * not allowed.
 *
 * @param {Context} context - The Yarn constraint context.
 */
function enforceNoInstallScripts({ Yarn }) {
  for (const workspace of Yarn.workspaces()) {
    for (const script of bannedInstallScripts) {
      if (workspace.manifest.scripts?.[script] !== undefined) {
        workspace.unset(`scripts.${script}`);
      }
    }
  }
}

/**
 * Keeps transport packages independent of Brunch mechanism and substrates.
 * The one inward edge is core, for Brunch's named constants.
 *
 * @param {Context} context - The Yarn constraint context.
 */
function enforceBrunchTransportBoundary({ Yarn }) {
  for (const dependency of Yarn.dependencies()) {
    if (
      !dependency.workspace.ident.startsWith(brunchAgentTransportPrefix) ||
      dependency.ident === "@flue/sdk" ||
      dependency.ident === brunchAgentCore ||
      (!dependency.ident.startsWith(`${brunchAgentCore}-`) &&
        !brunchSubstrateScopes.some((scope) =>
          dependency.ident.startsWith(scope),
        ))
    ) {
      continue;
    }

    dependency.error(
      `${dependency.workspace.ident} is a transport and cannot depend on ${dependency.ident}`,
    );
  }
}

module.exports = defineConfig({
  async constraints(context) {
    enforceConsistentDependenciesAcrossTheProject(context);
    enforceNoDualTypeDependencies(context);
    enforceProtocols(context);
    enforceDevDependenciesAreProperlyDeclared(context);
    enforceNoInstallScripts(context);
    enforceBrunchTransportBoundary(context);
  },
});
