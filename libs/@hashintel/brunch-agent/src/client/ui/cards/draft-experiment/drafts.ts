import type { DraftPetrinautExperimentInput } from "@hashintel/brunch-agent";
import type {
  PetrinautExperimentProgress,
  PetrinautExperimentResult,
  SDCPN,
} from "@hashintel/petrinaut-core";
import type { prepareExperiment } from "@hashintel/petrinaut/react";

export type PreparedExperiment = ReturnType<typeof prepareExperiment>;

/** Editor-local memory only: neither the document nor Flue history stores Run or Dismiss. */
type EditorDraftRun =
  | { phase: "idle" }
  | {
      phase: "running";
      controller: AbortController;
      progress: PetrinautExperimentProgress | null;
    }
  | { phase: "finished"; result: PetrinautExperimentResult }
  | {
      phase: "failed";
      message: string;
      /** The host's error result, when it reported one rather than throwing. */
      result?: PetrinautExperimentResult;
    };

export type EditorDraft = {
  toolCallId: string;
  input: DraftPetrinautExperimentInput;
  /** Frozen model the person reviewed, including simulation-only inputs. */
  definition: SDCPN;
  /** What the card prepared against the model at draft time; null if refused. */
  prepared: PreparedExperiment | null;
  /** Why preparation refused, when it did. */
  invalid: string | null;
  dismissed: boolean;
  run: EditorDraftRun;
  /** One completion turn per local run, independent of the original tool output. */
  followUp?: "pending" | "sent" | "failed" | "unconfirmed";
  /** Retained across retries/remounts, including an ambiguous admission. */
  followUpMessageId?: string;
};

type EditorDraftsState = {
  currentToolCallId: string | null;
  drafts: ReadonlyMap<string, EditorDraft>;
};

const createEditorDrafts = () => {
  let state: EditorDraftsState = {
    currentToolCallId: null,
    drafts: new Map(),
  };
  const listeners = new Set<() => void>();
  const publish = (next: EditorDraftsState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: (): EditorDraftsState => state,
    /** Remounting an existing card must not revive it or supersede a newer one. */
    register: (draft: EditorDraft): EditorDraft => {
      const existing = state.drafts.get(draft.toolCallId);
      if (existing) return existing;
      const drafts = new Map(state.drafts);
      drafts.set(draft.toolCallId, draft);
      publish({ currentToolCallId: draft.toolCallId, drafts });
      return draft;
    },
    update: (
      toolCallId: string,
      patch: Partial<Omit<EditorDraft, "toolCallId">>,
    ) => {
      const existing = state.drafts.get(toolCallId);
      if (!existing) return;
      const drafts = new Map(state.drafts);
      drafts.set(toolCallId, { ...existing, ...patch });
      publish({ ...state, drafts });
    },
  };
};

// The definition store survives panel remounts, but belongs to one editor.
// Weak keys release drafts when that editor is disposed rather than retaining
// every model and run in a tab-wide singleton. Callers pass the Brunch
// plugin's `api.document.net`: the card and the follow-up control read the
// same `api`, whose families Petrinaut builds once per editor.
//
// Within an editor, drafts belong to the owner their call was issued to: the
// actor, endpoint and conversation (`hostTurnOwnerOf`). A tool call id is
// only unique within its conversation, so each owner keeps its own drafts,
// current draft and follow-up state.
type EditorDrafts = ReturnType<typeof createEditorDrafts>;
let editors = new WeakMap<object, Map<string, EditorDrafts>>();
export const editorDraftsFor = (definitionStore: object, owner: string) => {
  let owners = editors.get(definitionStore);
  if (!owners) {
    owners = new Map();
    editors.set(definitionStore, owners);
  }
  let drafts = owners.get(owner);
  if (!drafts) {
    drafts = createEditorDrafts();
    owners.set(owner, drafts);
  }
  return drafts;
};

/** Test seam: forget every editor's drafts, as a reload would. */
export const resetEditorDrafts = () => {
  editors = new WeakMap();
};
