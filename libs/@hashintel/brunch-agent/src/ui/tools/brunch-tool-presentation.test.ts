import { describe, expect, test } from "vitest";

import {
  brunchToolLifecycleTitles,
  resolveBrunchToolPresentation,
  visibleOrdinaryBrunchToolNames,
} from "./brunch-tool-presentation";

const states = ["pending", "success", "error"] as const;

describe("Brunch tool presentation", () => {
  test.each(visibleOrdinaryBrunchToolNames)(
    "presents every lifecycle for %s",
    (toolName) => {
      for (const state of states) {
        expect(
          resolveBrunchToolPresentation({
            toolName,
            state,
            input: {},
            output: {},
            error: state === "error" ? "actual failure" : undefined,
          })?.title,
        ).toBe(brunchToolLifecycleTitles[toolName][state]);
      }
    },
  );

  test("names activated skills and resources", () => {
    expect(
      resolveBrunchToolPresentation({
        toolName: "activate_skill",
        state: "success",
        input: { name: "elicitation" },
        output: undefined,
        error: undefined,
      }),
    ).toEqual({ title: "Activated skill: elicitation" });
    expect(
      resolveBrunchToolPresentation({
        toolName: "read_skill_resource",
        state: "success",
        input: {
          path: "/.flue/packaged-skills/skill%3Asdcpn-modelling%3Aabc/references/profile.md",
        },
        output: undefined,
        error: undefined,
      }),
    ).toEqual({
      title:
        "Reviewed modelling guidance: sdcpn-modelling / references/profile.md",
    });
  });

  test("titles a HASH save by what it did", () => {
    const save = (output: unknown) =>
      resolveBrunchToolPresentation({
        toolName: "app_save_net",
        state: "success",
        input: {},
        output,
        error: undefined,
      });

    expect(save({ status: "saved", savedAt: "now" })?.title).toBe(
      "Saved the net",
    );
    expect(save({ saved: true, title: "Replenishment" })?.title).toBe(
      "Saved the net",
    );
    for (const notStarted of [
      { status: "not-started", reason: "Declined" },
      { saved: false, reason: "Declined" },
    ]) {
      expect(save(notStarted)).toEqual({
        title: "Did not save the net",
        detail: "Declined",
        tone: "neutral",
      });
    }
    for (const unconfirmed of [
      { status: "unconfirmed", error: "Timed out" },
      { saved: false, error: "Timed out", note: "Tell the user." },
    ]) {
      expect(save(unconfirmed)).toEqual({
        title: "Could not confirm the save",
        detail: "Timed out",
        tone: "danger",
      });
    }
  });

  test("names the requested HASH read or save while it has no result", () => {
    const pending = (toolName: string) =>
      resolveBrunchToolPresentation({
        toolName,
        state: "pending",
        input: {},
        output: undefined,
        error: undefined,
      })?.title;

    expect(pending("hash_query_entities")).toBe("Look up entities in HASH");
    expect(pending("hash_query_entity_types")).toBe(
      "Look up entity types in HASH",
    );
    expect(pending("hash_query_webs")).toBe("List your HASH webs");
    expect(pending("app_save_net")).toBe("Save the net");
  });

  test("titles a Ledger compile by its lifecycle", () => {
    expect(
      resolveBrunchToolPresentation({
        toolName: "ledger_compile",
        state: "pending",
        input: {},
        output: undefined,
        error: undefined,
      }),
    ).toEqual({ title: "Read the Ledger", tone: "pending" });
  });

  test("fails safe when a skill resource path is malformed", () => {
    expect(() =>
      resolveBrunchToolPresentation({
        toolName: "read_skill_resource",
        state: "pending",
        input: { path: "/skills/%E0%A4%A" },
        output: undefined,
        error: undefined,
      }),
    ).not.toThrow();
    expect(
      resolveBrunchToolPresentation({
        toolName: "read_skill_resource",
        state: "pending",
        input: { path: "/skills/%E0%A4%A" },
        output: undefined,
        error: undefined,
      }),
    ).toEqual({
      title: "Review modelling guidance: %E0%A4%A",
      tone: "pending",
    });
  });

  test("marks ordinary pending rows gold and typed refusals compact neutral", () => {
    const entries = [
      [
        "claim/create",
        {
          text: "The crew is sized by shift.",
          entities: ["e9"],
          origin: "stated",
          status: "confirmed",
        },
      ],
    ];
    expect(
      resolveBrunchToolPresentation({
        toolName: "ledger_commit",
        state: "pending",
        input: { entries },
        output: undefined,
        error: undefined,
      }),
    ).toEqual({ title: "Record in the Ledger", tone: "pending" });
    const message = "Unknown entity e9.";
    expect(
      resolveBrunchToolPresentation({
        toolName: "ledger_commit",
        state: "success",
        input: { entries },
        output: {
          status: "refused",
          applied: false,
          code: "unknown-address",
          message,
          revision: 0,
        },
        error: undefined,
      }),
    ).toEqual({
      title: "Ledger commit needs correction",
      tone: "neutral",
      items: [message],
    });
    expect(
      resolveBrunchToolPresentation({
        toolName: "ledger_commit",
        state: "success",
        input: {},
        output: { status: "refused", message: "Missing code and revision." },
        error: undefined,
      }),
    ).toEqual({ title: "Recorded in the Ledger" });
    expect(
      resolveBrunchToolPresentation({
        toolName: "ledger_commit",
        state: "error",
        input: {},
        output: undefined,
        error: "History unavailable",
      }),
    ).toEqual({ title: "Could not record in the Ledger" });
  });

  test("titles a recorded commit whose addresses carry a kind as recorded", () => {
    expect(
      resolveBrunchToolPresentation({
        toolName: "ledger_commit",
        state: "success",
        input: {
          entries: [
            [
              "reflection/create",
              {
                text: "The Queue place holds waiting cases.",
                netElements: [{ kind: "place", id: "queue" }],
                claims: ["c1"],
              },
            ],
          ],
        },
        output: {
          status: "recorded",
          commitId: "ledger-1",
          revision: 1,
          ids: ["r1"],
        },
        error: undefined,
      }),
    ).toEqual({ title: "Recorded in the Ledger" });
  });

  const threeChanges = {
    changes: [
      ["addPlace", { id: "queue" }],
      ["addTransition", { id: "serve" }],
      ["removePlace", { placeId: "old" }],
    ],
  };
  const netChange = (output: unknown) =>
    resolveBrunchToolPresentation({
      toolName: "net_change",
      state: "success",
      input: threeChanges,
      output,
      error: undefined,
    });
  const envelope = (output: unknown) => ({
    brunchBrowserResult: true,
    output,
    metadata: { documentRevision: { before: "a", after: "b" } },
  });

  test("presents a net_change that made every change as one step with its count", () => {
    expect(
      resolveBrunchToolPresentation({
        toolName: "net_change",
        state: "pending",
        input: threeChanges,
        output: undefined,
        error: undefined,
      }),
    ).toEqual({
      title: "Change the net",
      detail: "3 changes",
      tone: "pending",
    });
    expect(
      netChange(
        envelope({
          changes: [
            { status: "applied", title: "Added place Queue" },
            { status: "applied", title: "Added transition Serve" },
            { status: "applied", title: "Removed place Old" },
          ],
          ledger: { status: "recorded", ids: ["r1"] },
        }),
      ),
    ).toEqual({ title: "Changed the net", detail: "3 changes" });
  });

  test("presents a net_change whose changes all left the net as it was as one that did not change it, without saying why", () => {
    expect(
      netChange(
        envelope({
          changes: [
            { status: "unchanged", reason: "Added place Queue left it." },
            { status: "unchanged", reason: "Added transition Serve left it." },
            { status: "unchanged", reason: "Removed place Old left it." },
          ],
        }),
      ),
    ).toEqual({
      title: "Did not change the net",
      detail: "None of its 3 changes made a difference to it.",
      tone: "neutral",
    });
  });

  test("presents a net_change with applied and unchanged changes as a change, with how many made no difference", () => {
    expect(
      netChange(
        envelope({
          changes: [
            { status: "applied", title: "Added place Queue" },
            { status: "applied", title: "Added transition Serve" },
            { status: "unchanged", reason: "Removed place Old left it." },
          ],
        }),
      ),
    ).toEqual({
      title: "Changed the net",
      detail: "2 of 3 changes",
      items: ["1 change made no difference to the net."],
    });
  });

  test("presents a net_change whose receipt was refused after its changes ran by what the changes did", () => {
    expect(
      netChange(
        envelope({
          changes: [
            { status: "applied", title: "Added place Queue" },
            { status: "applied", title: "Added transition Serve" },
            { status: "applied", title: "Removed place Old" },
          ],
          ledger: {
            status: "refused",
            applied: false,
            code: "unknown-address",
            message: "Unknown claim c9.",
            revision: 1,
          },
        }),
      ),
    ).toEqual({ title: "Changed the net", detail: "3 changes" });
  });

  test("presents a net_change that stopped part-way with what failed and what was left", () => {
    expect(
      netChange(
        envelope({
          changes: [
            { status: "applied", title: "Added place Queue" },
            { status: "failed", reason: "No transition named Serve." },
            { status: "not-attempted" },
          ],
        }),
      ),
    ).toEqual({
      title: "Changed part of the net",
      detail: "1 of 3 changes made",
      tone: "neutral",
      items: [
        "A change could not be made: No transition named Serve.",
        "The change after it was not made.",
      ],
    });
  });

  test("presents a net_change the Ledger refused as one that changed nothing", () => {
    expect(
      netChange({
        changes: [
          { status: "not-attempted" },
          { status: "not-attempted" },
          { status: "not-attempted" },
        ],
        ledger: {
          status: "refused",
          applied: false,
          code: "concurrent-commit",
          message:
            "An earlier ledger_commit in this response has not settled; wait for its result.",
          revision: 1,
        },
      }),
    ).toEqual({
      title: "Did not change the net",
      detail:
        "Its reasons could not be recorded in the Ledger, so none of its 3 changes were made.",
      tone: "neutral",
    });
  });

  test("presents a net_change the person declined as one that changed nothing", () => {
    expect(
      netChange(
        envelope({
          applied: false,
          reason: "The user denied this destructive edit.",
        }),
      ),
    ).toEqual({
      title: "Did not change the net",
      detail: "None of its 3 changes were made.",
      tone: "neutral",
    });
  });

  test("does not present unknown tools", () => {
    expect(
      resolveBrunchToolPresentation({
        toolName: "future_tool",
        state: "success",
        input: {},
        output: {},
        error: undefined,
      }),
    ).toBeUndefined();
  });
});
