/**
 * Every package that depends on a patched Flue or Pi package must resolve the
 * patched copy. Root resolutions select patches by version range, so a bump
 * that misses a selector installs the unpatched release beside the patched one
 * without any install or type error. Ask Yarn for the resolved graph rather
 * than re-deriving its resolution rules.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "vitest";

const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));

/** The packages `docs/dependency-patches.md` records as carrying Brunch-owned patches. */
const patchedPackages = [
  "@flue/runtime",
  "@earendil-works/pi-agent-core",
  "@earendil-works/pi-ai",
];

type WhyLine = {
  value: string;
  children: Record<string, { locator: string }>;
};

const resolvedEdges = async (ident: string) => {
  const { stdout } = await promisify(execFile)(
    "yarn",
    ["why", ident, "--json"],
    { cwd: repositoryRoot },
  );
  return stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      const { value: dependent, children } = JSON.parse(line) as WhyLine;
      return Object.values(children).map(({ locator }) => ({
        dependent,
        locator,
      }));
    });
};

type Edge = { dependent: string; locator: string };

/**
 * The only edges allowed an unpatched copy, each named exactly: `@apps/hash-agent`
 * runs its own Pi Durable runtime on the Pi AI release Pi Durable is built
 * against (`yarn.config.cjs` exempts that one dependency from alignment). They
 * exist only where the workspace does: a graph pruned to Brunch's packages, as
 * CI prunes it, has none.
 */
const hashAgentWorkspace = "@apps/hash-agent";
const hashAgentUnpatchedEdges: Record<string, Edge[]> = {
  "@earendil-works/pi-ai": [
    {
      dependent: "@apps/hash-agent@workspace:apps/hash-agent",
      locator: "@earendil-works/pi-ai@npm:1.10.0",
    },
    {
      dependent: "@earendil-works/pi-durable@npm:1.10.0",
      locator: "@earendil-works/pi-ai@npm:1.10.0",
    },
  ],
};

/** The workspaces of the checked-out graph, whatever produced it. */
const workspaceNames = async () => {
  const { stdout } = await promisify(execFile)(
    "yarn",
    ["workspaces", "list", "--json"],
    { cwd: repositoryRoot },
  );
  return new Set(
    stdout
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => (JSON.parse(line) as { name: string }).name),
  );
};

const byEdge = (left: Edge, right: Edge) =>
  `${left.dependent} ${left.locator}`.localeCompare(
    `${right.dependent} ${right.locator}`,
  );

test.each(patchedPackages)(
  "every dependent of %s resolves its patched copy",
  async (ident) => {
    const edges = await resolvedEdges(ident);

    expect(edges.length).toBeGreaterThan(0);
    const unpatched = edges.filter(
      ({ locator }) => !locator.startsWith(`${ident}@patch:`),
    );
    const workspaces = await workspaceNames();
    // A failed or empty workspace listing must not pass as a pruned graph.
    expect(workspaces.has("@apps/brunch-agent")).toBe(true);
    const expected = workspaces.has(hashAgentWorkspace)
      ? (hashAgentUnpatchedEdges[ident] ?? [])
      : [];
    expect(unpatched.toSorted(byEdge)).toEqual(expected.toSorted(byEdge));
  },
);
