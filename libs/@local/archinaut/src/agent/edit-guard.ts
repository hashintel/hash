/**
 * What the agent may propose to change: pages and READMEs under the
 * content directory and the covered packages, and the annotation comments
 * in their source files, nothing else. The guard runs on the dev server
 * before a proposal is shown and again before it is written, so a path or
 * a hunk the model invents never reaches the disk.
 */

import { isAbsolute, relative, resolve, sep } from "node:path";

export interface EditGuardOptions {
  /** Absolute repository root. */
  root: string;
  /** Repo-relative directories edits may land in: the content directory and the covered packages. */
  allowedDirectories: string[];
}

export interface EditProposal {
  /** Repo-relative, posix. */
  path: string;
  before: string;
  after: string;
}

export type EditVerdict =
  | { ok: true; absolutePath: string }
  | { ok: false; reason: string };

const proseExtensions = [".md", ".mdx"];
const sourceExtensions = [".ts", ".tsx", ".js", ".mjs", ".py"];

/** A line that lives in a comment, whichever of the covered languages wrote it. */
const isCommentLine = (line: string): boolean =>
  /^\s*(?:\/\*\*?|\*\/?|\/\/|#(?!!)|---)/u.test(line) || line.trim() === "";

/** Lines on one side and not the other, as a multiset difference. */
const changedLines = (before: string, after: string): string[] => {
  const count = new Map<string, number>();
  for (const line of before.split("\n")) {
    count.set(line, (count.get(line) ?? 0) + 1);
  }
  const changed: string[] = [];
  for (const line of after.split("\n")) {
    const remaining = count.get(line) ?? 0;
    if (remaining === 0) {
      changed.push(line);
    } else {
      count.set(line, remaining - 1);
    }
  }
  for (const [line, remaining] of count) {
    for (let index = 0; index < remaining; index += 1) {
      changed.push(line);
    }
  }
  return changed;
};

export const createEditGuard = (options: EditGuardOptions) => {
  const root = resolve(options.root);
  const allowed = options.allowedDirectories.map((directory) =>
    resolve(root, directory),
  );
  const within = (absolute: string, parent: string): boolean => {
    const rel = relative(parent, absolute);
    return (
      rel !== "" &&
      !rel.startsWith("..") &&
      !isAbsolute(rel) &&
      !rel.split(sep).includes("node_modules")
    );
  };
  return {
    check: (proposal: EditProposal): EditVerdict => {
      if (isAbsolute(proposal.path) || proposal.path.includes("\0")) {
        return { ok: false, reason: "paths are repo-relative" };
      }
      const absolute = resolve(root, proposal.path);
      if (!within(absolute, root)) {
        return {
          ok: false,
          reason: `${proposal.path} is outside the repository`,
        };
      }
      if (!allowed.some((directory) => within(absolute, directory))) {
        return {
          ok: false,
          reason: `${proposal.path} is outside the content directory and the covered packages`,
        };
      }
      const lower = proposal.path.toLowerCase();
      if (proseExtensions.some((extension) => lower.endsWith(extension))) {
        return { ok: true, absolutePath: absolute };
      }
      if (sourceExtensions.some((extension) => lower.endsWith(extension))) {
        const offending = changedLines(proposal.before, proposal.after).filter(
          (line) => !isCommentLine(line),
        );
        return offending.length === 0
          ? { ok: true, absolutePath: absolute }
          : {
              ok: false,
              reason: `only comment lines may change in a source file; this edit changes code: ${JSON.stringify(offending[0])}`,
            };
      }
      return {
        ok: false,
        reason: `${proposal.path}: only .md, .mdx and annotation comments in source files may change`,
      };
    },
  };
};

export type EditGuard = ReturnType<typeof createEditGuard>;
