import { describe, expect, it } from "vitest";

import {
  docHandleContractChecks,
  DocHandleContractViolation,
  type DocHandleContractSetup,
} from "./doc-handle-contract-checks";
import { createJsonDocHandle } from "./json-doc-handle/create-json-doc-handle";

import type { PetrinautDocHandle } from "./types";

const openJsonDocHandle = ({
  initial,
  readonly,
}: DocHandleContractSetup): PetrinautDocHandle =>
  createJsonDocHandle({ initial, capabilities: { readonly } });

/** The names of the checks the handles `open` returns do not pass. */
const brokenRules = async (
  open: (setup: DocHandleContractSetup) => PetrinautDocHandle,
): Promise<string[]> => {
  const outcomes = await Promise.all(
    docHandleContractChecks.map(async (check) => {
      try {
        await check.run(open);
        return null;
      } catch (error) {
        expect(error).toBeInstanceOf(DocHandleContractViolation);
        return check.name;
      }
    }),
  );
  return outcomes.filter((name) => name !== null);
};

/** A JSON handle with one member replaced by a version that breaks a rule. */
const breaking =
  (
    replace: (
      handle: PetrinautDocHandle,
      setup: DocHandleContractSetup,
    ) => Partial<PetrinautDocHandle>,
  ) =>
  (setup: DocHandleContractSetup): PetrinautDocHandle => {
    const handle = openJsonDocHandle(setup);
    return { ...handle, ...replace(handle, setup) };
  };

describe("docHandleContractChecks", () => {
  it.each([
    {
      fault: "builds the document again on every doc() call",
      open: breaking((handle) => ({
        doc: () => {
          const current = handle.doc();
          return current && { ...current };
        },
      })),
      rule: "returns the same document object until a change",
    },
    {
      fault: "serves the document as it was given",
      open: breaking((_handle, { initial }) => ({ doc: () => initial })),
      rule: "serves a document with nothing in it that its capabilities rule out",
    },
    {
      fault: "has an id that is not a UUID",
      open: breaking(() => ({ id: "My net" })),
      rule: "has a lowercase UUID as id, and keeps it",
    },
    {
      fault: "swallows what a change throws",
      open: breaking((handle) => ({
        change: (fn) => {
          try {
            handle.change(fn);
          } catch {
            // The fault under test.
          }
        },
      })),
      rule: "leaves the document as it was, emits nothing and rethrows when the change throws",
    },
    {
      fault: "emits every event twice",
      open: breaking((handle) => ({
        subscribe: (listener) =>
          handle.subscribe((event) => {
            listener(event);
            listener(event);
          }),
      })),
      rule: "emits one event for a change, before change() returns, carrying the new document",
    },
    {
      fault: "emits on the next microtask",
      open: breaking((handle) => ({
        subscribe: (listener) =>
          handle.subscribe((event) => {
            void Promise.resolve().then(() => listener(event));
          }),
      })),
      rule: "emits one event for a change, before change() returns, carrying the new document",
    },
    {
      fault: "emits patches for another change",
      open: breaking((handle) => ({
        subscribe: (listener) =>
          handle.subscribe((event) => listener({ ...event, patches: [] })),
      })),
      rule: "gives patches, when it gives any, that turn the previous document into the next",
    },
    {
      fault: "keeps calling a listener that unsubscribed",
      open: breaking((handle) => ({
        subscribe: (listener) => {
          handle.subscribe(listener);
          return () => {};
        },
      })),
      rule: "calls every listener, and none that has unsubscribed",
    },
    {
      fault: "says it is read-only and applies changes",
      open: (setup: DocHandleContractSetup) => ({
        ...openJsonDocHandle({ ...setup, readonly: false }),
        capabilities: { readonly: setup.readonly },
      }),
      rule: "ignores a change when it is read-only",
    },
    {
      fault: "does not name the history entry an undo put the document at",
      open: breaking((handle) => ({
        subscribe: (listener) =>
          handle.subscribe(({ restored: _restored, ...event }) =>
            listener(event),
          ),
      })),
      rule: "undoes and redoes a change, and names the history entry in each event",
    },
  ])("reports a handle that $fault", async ({ open, rule }) => {
    expect(await brokenRules(open)).toContain(rule);
  });
});
