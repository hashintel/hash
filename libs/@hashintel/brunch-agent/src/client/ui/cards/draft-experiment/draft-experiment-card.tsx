import { use, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  browserToolFacts,
  brunchTools,
  canonicalContent,
  type DraftPetrinautExperimentInput,
  draftPetrinautExperimentInputSchema,
  type DraftPetrinautExperimentOutput,
  draftPetrinautExperimentOutputSchema,
  parseClientToolResultMetadata,
} from "@hashintel/brunch-agent";
import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getLatestNetDefinitionToolName } from "@hashintel/petrinaut-core";
import {
  openPetrinautSimulationResource,
  prepareExperiment,
} from "@hashintel/petrinaut/react";
import { useStore } from "@hashintel/petrinaut/ui/plugin";

import { documentRevisionOf } from "../../../hosts/petrinaut/document-revision";
import { runCheckedExperiment } from "../../../hosts/petrinaut/experiments/run-checked-experiment";
import {
  definePetrinautAiInteractiveTool,
  type PetrinautAiInteractiveToolWidgetProps,
} from "../../../tools/ai-interactive-tool";
import { WithBrunchEditorApi } from "../../editor-api";
import { ExperimentExecutionCard } from "../experiment-execution-card";
import { LocalToolCallAuthorityContext } from "../local-tool-call-authority";
import {
  describeBudget,
  describeExperiment,
  metricRoles,
  nameOfMetric,
  preparationDiffers,
  summarizeForAgent,
} from "./describe-draft";
import { editorDraftsFor, type PreparedExperiment } from "./drafts";

import type { PageSession } from "../../../flue/open-session";
import type { BrunchEditorApi } from "../../../hosts/petrinaut/editor-api";
import type { CommittedMessage } from "../../../session/server-record";
import type {
  PetrinautDocHandle,
  PetrinautExperimentRequest,
  SDCPN,
} from "@hashintel/petrinaut-core";

/** The part of the Brunch plugin's `api` the draft card uses. */
export type BrunchDraftExperimentApi = {
  readonly document: Pick<
    BrunchEditorApi["document"],
    "net" | "imports" | "extensions"
  >;
  readonly experiments: BrunchEditorApi["experiments"];
  readonly editor: Pick<BrunchEditorApi["editor"], "navigate">;
};

const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "3",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "neutral.a30",
  borderRadius: "lg",
  backgroundColor: "neutral.s00",
});

const statusStyle = css({
  color: "neutral.s90",
  textStyle: "xs",
  fontWeight: "medium",
  letterSpacing: "smallCaps",
  textTransform: "uppercase",
});

const titleStyle = css({
  color: "neutral.s100",
  fontSize: "sm",
  fontWeight: "semibold",
});

const bodyStyle = css({
  color: "neutral.s90",
  fontSize: "sm",
  lineHeight: "relaxed",
});

const sectionLabelStyle = css({
  color: "neutral.s80",
  textStyle: "xs",
  fontWeight: "medium",
  marginTop: "1",
});

const listStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  paddingLeft: "4",
  color: "neutral.s90",
  fontSize: "xs",
  lineHeight: "relaxed",
  listStyleType: "disc",
});

const tagStyle = css({
  marginLeft: "1",
  paddingX: "1",
  borderRadius: "sm",
  backgroundColor: "neutral.a10",
  color: "neutral.s80",
  textStyle: "xs",
  fontWeight: "medium",
});

const noticeStyle = css({
  padding: "2",
  borderRadius: "md",
  backgroundColor: "yellow.a10",
  color: "neutral.s100",
  fontSize: "xs",
  lineHeight: "relaxed",
});

const errorStyle = css({
  padding: "2",
  borderRadius: "md",
  backgroundColor: "red.a10",
  color: "neutral.s100",
  fontSize: "xs",
  lineHeight: "relaxed",
});

const actionsStyle = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "2",
  justifyContent: "flex-end",
  marginTop: "1",
});

/** Resolve only the history before the exact issued call, never a model-supplied citation. */
export const resolveDraftAuthorityFromHistory = async (
  snapshot: { readonly messages: readonly CommittedMessage[] },
  draftCallId: string,
): Promise<string> => {
  const positions = snapshot.messages.flatMap((message, messageIndex) =>
    message.role === "assistant" && message.purpose === "assistant"
      ? message.parts.flatMap((part, partIndex) =>
          part.type === "dynamic-tool" &&
          part.toolCallId === draftCallId &&
          part.toolName === brunchTools.draftPetrinautExperiment
            ? [{ messageIndex, partIndex }]
            : [],
        )
      : [],
  );
  const position = positions[0];
  if (!position)
    throw new Error("Issued draft is absent from conversation history.");
  const message = snapshot.messages[position.messageIndex];
  if (!message) throw new Error("Draft history is incomplete.");
  const prefix = {
    messages: [
      ...snapshot.messages.slice(0, position.messageIndex),
      { ...message, parts: message.parts.slice(0, position.partIndex) },
    ],
  };
  const calls = prefix.messages.flatMap((entry) =>
    entry.role === "assistant" && entry.purpose === "assistant"
      ? entry.parts.filter((part) => part.type === "dynamic-tool")
      : [],
  );
  // The draft must follow a net read with no document change after it.
  const relevant = calls.filter(
    (call) =>
      browserToolFacts(call.toolName).runsOnNet &&
      (call.toolName === getLatestNetDefinitionToolName ||
        browserToolFacts(call.toolName).documentRevision === "change"),
  );
  const latest = relevant.at(-1);
  if (
    latest?.toolName !== getLatestNetDefinitionToolName ||
    latest.state !== "output-available"
  )
    throw new Error(
      "The AI assistant needs to read the latest model before drafting.",
    );
  // The sidecar is taken from any recorded object, enveloped or not.
  const recorded = latest.output;
  const metadata =
    typeof recorded === "object" && recorded !== null && "metadata" in recorded
      ? parseClientToolResultMetadata(recorded.metadata)
      : undefined;
  const revision = metadata?.documentRevision.before;
  if (revision === undefined)
    throw new Error(
      "The AI assistant’s latest model read has no document revision.",
    );
  return revision;
};

type WidgetProps = PetrinautAiInteractiveToolWidgetProps<
  DraftPetrinautExperimentInput,
  DraftPetrinautExperimentOutput
>;

// `false` is a disclosed reporting-only semantic judgment, not host-verified consent.
// Hard restrictions and omitted blocksRun fail closed; no request constraints are enforced.
const conditionBlocksRun = (
  condition: DraftPetrinautExperimentInput["unsupported"][number],
) => condition.blocksRun !== false;

// Two stable snapshots rather than one fresh object: useSyncExternalStore
// compares snapshots by identity and would re-render without end otherwise.
const useEditorDraft = (
  editorDrafts: ReturnType<typeof editorDraftsFor>,
  toolCallId: string,
) => {
  const draft = useSyncExternalStore(editorDrafts.subscribe, () =>
    editorDrafts.get().drafts.get(toolCallId),
  );
  const isCurrent = useSyncExternalStore(
    editorDrafts.subscribe,
    () => editorDrafts.get().currentToolCallId === toolCallId,
  );
  return { draft, isCurrent };
};

const prepareOrExplain = (
  request: PetrinautExperimentRequest,
  definition: Parameters<typeof prepareExperiment>[1],
  title: string,
):
  | { prepared: PreparedExperiment; error: null }
  | { prepared: null; error: string } => {
  try {
    return {
      prepared: prepareExperiment(request, definition, title),
      error: null,
    };
  } catch (caught) {
    return {
      prepared: null,
      error: caught instanceof Error ? caught.message : String(caught),
    };
  }
};

/**
 * The card itself, rendered inside Petrinaut's tree so it can read the live
 * definition and the stock experiment host. Exported for direct rendering in
 * tests; the app mounts it through the interactive-tool definition below.
 */
export const BrunchDraftExperimentWidget = ({
  args: input,
  result,
  readTitle,
  handle,
  readDraftAuthority,
  claimAndSubmit,
  toolCallId,
  owner,
  api,
}: WidgetProps & {
  readTitle: () => string;
  /** Whom this call was issued to: the actor, endpoint and conversation. */
  owner: string;
  /**
   * The open document's handle. Brunch hashes `handle.doc()`, disabled-extension
   * data included; `api.document.net` leaves that data out, so it cannot check
   * a revision. Taking the handle keeps that choice inside the card.
   */
  handle: Pick<PetrinautDocHandle, "doc">;
  readDraftAuthority: (toolCallId: string) => Promise<string>;
  /**
   * Claim the issued call, then submit what `prepareOutput` resolves to, so
   * the lease covers preparation. `prepareOutput` gets the claim's signal.
   * `onDelivered` runs only for a delivered result whose claim still stands;
   * otherwise this rejects.
   */
  claimAndSubmit: (
    prepareOutput: (
      signal: AbortSignal,
    ) => Promise<DraftPetrinautExperimentOutput>,
    onDelivered: () => void,
  ) => Promise<void>;
  api: BrunchDraftExperimentApi;
}) => {
  // The card settles through the issued call, so it awaits until the call's result arrives.
  const state = result === undefined ? "awaiting" : "submitted";
  const experiments = useStore(api.experiments.records);
  const optimizationUnavailableReason = useStore(
    api.experiments.optimizationUnavailableReason,
  );
  const executionUnavailable =
    input.experiment.execution.mode === "optimize"
      ? optimizationUnavailableReason
      : null;
  const editorDrafts = editorDraftsFor(api.document.net, owner);
  const { draft, isCurrent } = useEditorDraft(editorDrafts, toolCallId);
  const preparedOnceRef = useRef(false);
  const [reviewed, setReviewed] = useState<{
    prepared: PreparedExperiment;
    definition: SDCPN;
  } | null>(null);
  const [reviewAccepted, setReviewAccepted] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [preparationFailure, setPreparationFailure] = useState<{
    kind: "prepare" | "submit";
    message: string;
  } | null>(null);
  // Whether this panel delivered the call is known only once the effect below
  // has run, so until then an awaiting card reads as prepared here.
  const [preparation, setPreparation] = useState<
    "unchecked" | "here" | "elsewhere" | "finished"
  >("unchecked");
  const submissionPending =
    preparation === "here" ||
    (preparation === "unchecked" && state === "awaiting");
  const pendingElsewhere = preparation === "elsewhere" && state === "awaiting";

  const { deliveredHere, deliveries } = use(LocalToolCallAuthorityContext);

  // A freshly streamed call prepares once against the live model and reports
  // back so Brunch's turn can continue. Run and Dismiss come after and are
  // not reported through the tool result. Only the panel whose stream
  // delivered the call claims it; another panel shows it as pending until
  // the history settles it.
  useEffect(() => {
    if (state !== "awaiting" || preparedOnceRef.current) return;
    if (!deliveredHere(toolCallId)) {
      // eslint-disable-next-line react/set-state-in-effect -- whether this panel delivered the call is readable only from effects
      setPreparation("elsewhere");
      return;
    }
    preparedOnceRef.current = true;
    setPreparation("here");
    const initialDefinition = handle.doc();
    if (!initialDefinition) {
      setPreparationFailure({
        kind: "prepare",
        message: "The bound browser document is unavailable.",
      });
      setPreparation("finished");
      return;
    }
    let candidate: Parameters<typeof editorDrafts.register>[0] | undefined;
    const prepareOutput = async (
      signal: AbortSignal,
    ): Promise<DraftPetrinautExperimentOutput> => {
      signal.throwIfAborted();
      let definition: SDCPN = initialDefinition;
      let outcome: ReturnType<typeof prepareOrExplain>;
      try {
        const readRevision = await readDraftAuthority(toolCallId);
        signal.throwIfAborted();
        const latestDefinition = handle.doc();
        if (latestDefinition) definition = latestDefinition;
        outcome =
          latestDefinition &&
          documentRevisionOf(latestDefinition) === readRevision
            ? prepareOrExplain(input.experiment, definition, readTitle())
            : {
                prepared: null,
                error:
                  "The model changed since the AI assistant read it. Ask it to draft again.",
              };
      } catch (caught) {
        // A draft whose claim ended is dropped, not reported as invalid.
        signal.throwIfAborted();
        outcome = {
          prepared: null,
          error: caught instanceof Error ? caught.message : String(caught),
        };
      }
      candidate = {
        toolCallId,
        input,
        definition,
        prepared: outcome.prepared,
        invalid: outcome.error,
        dismissed: false,
        run: { phase: "idle" as const },
      };
      const submissionDraft =
        editorDrafts.get().drafts.get(toolCallId) ?? candidate;
      return submissionDraft.prepared
        ? {
            status: "drafted",
            summary: `${summarizeForAgent(
              submissionDraft.prepared,
              submissionDraft.definition,
              submissionDraft.input.unsupported.length,
            )}${
              executionUnavailable === null
                ? ""
                : ` Execution unavailable: ${executionUnavailable}.`
            }`,
            diagnostics: [
              "No constraints or constraint policy are carried; nothing is enforced.",
              ...submissionDraft.input.unsupported.map(
                (condition) =>
                  `${conditionBlocksRun(condition) ? "Run blocked" : "Not carried"}: ${condition.condition}`,
              ),
              ...(executionUnavailable === null
                ? []
                : [`Execution unavailable: ${executionUnavailable}`]),
            ],
          }
        : {
            status: "invalid",
            summary: `The browser could not prepare this experiment against the current model: ${submissionDraft.invalid}`,
            diagnostics: [submissionDraft.invalid ?? "Preparation failed"],
          };
    };
    const submitAndRegister = async () => {
      try {
        await claimAndSubmit(prepareOutput, () => {
          if (candidate) editorDrafts.register(candidate);
        });
      } catch (caught) {
        setPreparationFailure({
          kind: "submit",
          message: caught instanceof Error ? caught.message : String(caught),
        });
        setPreparation("finished");
        return;
      }
      setPreparation("finished");
    };
    void submitAndRegister();
  }, [
    executionUnavailable,
    input,
    handle,
    readTitle,
    readDraftAuthority,
    editorDrafts,
    state,
    claimAndSubmit,
    deliveredHere,
    // Re-runs the effect when a delivery is recorded after it last ran.
    deliveries,
    toolCallId,
  ]);

  const definition =
    reviewed?.definition ?? draft?.definition ?? api.document.net.get();
  const displayedPrepared = reviewed?.prepared ?? draft?.prepared ?? null;
  const request = displayedPrepared?.request ?? null;
  const blocksRun = input.unsupported.some(conditionBlocksRun);
  const optimizationUnavailable =
    request?.execution.mode === "optimize" ? executionUnavailable : null;

  const onRun = async () => {
    // Read synchronously, not from the render closure: duplicate clicks or a
    // remounted copy of the same card must never start a second experiment.
    const latest = editorDrafts.get();
    const pending = latest.drafts.get(toolCallId);
    if (
      !pending?.prepared ||
      latest.currentToolCallId !== toolCallId ||
      pending.dismissed ||
      (pending.run.phase !== "idle" && pending.run.phase !== "failed") ||
      pending.input.unsupported.some(conditionBlocksRun) ||
      optimizationUnavailable !== null
    )
      return;
    // Prepare again against the model as it is now: Run must start what the
    // person sees, and a changed metric or parameter is shown before any call.
    const currentDefinition = structuredClone(api.document.net.get());
    const current = prepareOrExplain(
      pending.prepared.request,
      currentDefinition,
      readTitle(),
    );
    if (!current.prepared) {
      setRunError(current.error);
      return;
    }
    if (
      preparationDiffers(
        reviewed?.prepared ?? pending.prepared,
        current.prepared,
      ) ||
      canonicalContent(reviewed?.definition ?? pending.definition) !==
        canonicalContent(currentDefinition)
    ) {
      setReviewed({
        prepared: current.prepared,
        definition: currentDefinition,
      });
      setReviewAccepted(false);
      setRunError(null);
      return;
    }
    if (reviewed && !reviewAccepted) return;
    setRunError(null);
    // The accepted model becomes the draft's own below, so a later failure
    // shows the run error instead of an empty model-change review.
    setReviewed(null);
    setReviewAccepted(false);
    const controller = new AbortController();
    editorDrafts.update(toolCallId, {
      prepared: current.prepared,
      definition: currentDefinition,
      run: { phase: "running", controller, progress: null },
    });
    try {
      // A request whose code doesn't compile starts nothing and fails here.
      const result = await runCheckedExperiment(api, current.prepared.request, {
        signal: controller.signal,
        onProgress: (progress) =>
          editorDrafts.update(toolCallId, {
            run: { phase: "running", controller, progress },
          }),
      });
      editorDrafts.update(toolCallId, {
        run:
          result.status === "error"
            ? {
                phase: "failed",
                message: result.message ?? "The experiment failed.",
                result,
              }
            : { phase: "finished", result },
      });
    } catch (caught) {
      editorDrafts.update(toolCallId, {
        run: {
          phase: "failed",
          message: caught instanceof Error ? caught.message : String(caught),
        },
      });
    }
  };

  const heading = !draft
    ? submissionPending
      ? "Preparing draft"
      : preparationFailure
        ? preparationFailure.kind === "prepare"
          ? "Draft could not be prepared"
          : "Draft could not be submitted"
        : pendingElsewhere
          ? "Preparing in another editor"
          : "Not retained in this editor"
    : draft.invalid !== null
      ? "Could not be prepared"
      : draft.dismissed
        ? "Dismissed"
        : draft.run.phase === "failed"
          ? "Run failed"
          : isCurrent
            ? "Drafted — not run · not saved with the document"
            : "Superseded by a later draft";

  const canAct =
    draft !== undefined &&
    draft.invalid === null &&
    !draft.dismissed &&
    isCurrent &&
    (draft.run.phase === "idle" || draft.run.phase === "failed");
  const canRun = canAct && optimizationUnavailable === null;
  const run = draft?.run;
  const runResult =
    run?.phase === "finished" || run?.phase === "failed"
      ? run.result
      : undefined;
  const experimentId =
    run?.phase === "running"
      ? run.progress?.experimentId
      : runResult?.experimentId;
  const canViewExperiment =
    experimentId &&
    experiments.some((experiment) => experiment.id === experimentId);

  if (
    run &&
    run.phase !== "idle" &&
    draft.prepared &&
    !draft.dismissed &&
    !(run.phase === "failed" && (reviewed || runError))
  ) {
    return (
      <ExperimentExecutionCard
        request={draft.prepared.request}
        active={run.phase === "running"}
        progress={
          run.phase === "running" ? (run.progress ?? undefined) : undefined
        }
        result={runResult}
        error={run.phase === "failed" ? run.message : undefined}
        onCancel={
          run.phase === "running" ? () => run.controller.abort() : undefined
        }
        onRetry={
          run.phase === "failed" && canRun
            ? () => {
                void onRun();
              }
            : undefined
        }
        onViewExperiment={
          canViewExperiment
            ? () => {
                api.editor.navigate(
                  openPetrinautSimulationResource({
                    type: "experiment",
                    id: experimentId,
                  }),
                );
              }
            : undefined
        }
      />
    );
  }

  return (
    <section
      className={containerStyle}
      aria-label="Drafted experiment"
      data-draft-status={heading}
    >
      <p className={statusStyle}>{heading}</p>
      <p className={titleStyle}>{input.experiment.name}</p>
      {displayedPrepared ? (
        <>
          <p className={bodyStyle}>
            {describeExperiment(displayedPrepared, definition)}
          </p>
          <p className={bodyStyle}>
            {describeBudget(displayedPrepared.request)}
          </p>
          <p className={sectionLabelStyle}>Metrics</p>
          <ul className={listStyle}>
            {metricRoles(displayedPrepared.request, definition).map(
              (metric) => (
                <li key={metric.metricId}>
                  {metric.name}
                  <span className={tagStyle}>
                    {metric.role === "objective"
                      ? "objective"
                      : "reported, not enforced"}
                  </span>
                </li>
              ),
            )}
          </ul>
        </>
      ) : (
        <p className={bodyStyle}>
          {draft?.invalid ??
            (submissionPending
              ? "This experiment proposal is being prepared."
              : preparationFailure
                ? preparationFailure.kind === "prepare"
                  ? `The experiment proposal could not be prepared: ${preparationFailure.message}`
                  : `The prepared proposal could not be submitted: ${preparationFailure.message}`
                : pendingElsewhere
                  ? "This experiment proposal is being prepared in another editor."
                  : "This draft is from an earlier session. Ask the AI assistant to draft it again to run it.")}
        </p>
      )}
      <p className={sectionLabelStyle}>Declared</p>
      <ul className={listStyle}>
        {input.declarations.map((declaration) => (
          <li key={`${declaration.subject}:${declaration.statement}`}>
            <strong>{declaration.subject}</strong>: {declaration.statement}
          </li>
        ))}
      </ul>
      <p className={sectionLabelStyle}>Not carried into execution</p>
      {input.unsupported.length === 0 ? (
        <p className={bodyStyle}>
          No restrictions were stated, so none are enforced.
        </p>
      ) : (
        <ul className={listStyle}>
          {input.unsupported.map((condition) => (
            <li key={condition.condition}>
              {condition.condition} — {condition.reason}
              {condition.reportedByMetricId ? (
                <span className={tagStyle}>
                  reported by{" "}
                  {nameOfMetric(definition, condition.reportedByMetricId)}, not
                  enforced
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {blocksRun ? (
        <p className={noticeStyle} role="alert">
          Can’t run: a restriction isn’t supported. Ask the AI assistant to
          revise the proposal, or tell it you accept a run that only reports on
          it.
        </p>
      ) : null}
      {optimizationUnavailable !== null ? (
        <p className={errorStyle} role="alert">
          {optimizationUnavailable}
        </p>
      ) : null}
      {runError ? (
        <p className={errorStyle} role="alert">
          {runError}
        </p>
      ) : null}
      {reviewed && draft && canAct ? (
        <div className={noticeStyle}>
          <p role="status">
            The model changed since this was drafted. Review the changes below
            before running, or ask the AI assistant to draft it again.
          </p>
          <details>
            <summary>Review model changes</summary>
            {Object.keys({ ...draft.definition, ...reviewed.definition }).map(
              (section) => {
                const before = draft.definition[section as keyof SDCPN];
                const after = reviewed.definition[section as keyof SDCPN];
                if (canonicalContent(before) === canonicalContent(after))
                  return null;
                return (
                  <div key={section}>
                    <strong>{section}</strong>
                    <pre
                      className={css({
                        whiteSpace: "pre-wrap",
                        overflowWrap: "anywhere",
                      })}
                    >
                      {`Before: ${before === undefined ? "not set" : JSON.stringify(before, null, 2)}\nAfter: ${after === undefined ? "removed" : JSON.stringify(after, null, 2)}`}
                    </pre>
                  </div>
                );
              },
            )}
          </details>
        </div>
      ) : null}
      {canAct ? (
        <div className={actionsStyle}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => editorDrafts.update(toolCallId, { dismissed: true })}
            type="button"
          >
            Dismiss
          </Button>
          {canRun ? (
            reviewed && !reviewAccepted ? (
              <Button
                size="sm"
                tone="brand"
                disabled={blocksRun}
                onClick={() => setReviewAccepted(true)}
                type="button"
              >
                Accept current model
              </Button>
            ) : (
              <Button
                size="sm"
                tone="brand"
                disabled={blocksRun}
                onClick={() => {
                  void onRun();
                }}
                type="button"
              >
                {draft.run.phase === "failed"
                  ? reviewed
                    ? "Retry against current model"
                    : "Retry run"
                  : reviewed
                    ? "Run against current model"
                    : "Run"}
              </Button>
            )
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

/** How the draft claims the issued call it settles itself. */
type DraftBrowserCalls = Pick<PageSession, "claim">;

/**
 * The server awaits the draft call in band: claim the issued call, prepare
 * under its renewed lease, then settle it with the preparation result. A draft
 * changes no document, so a failed settlement is reported as failed, never as
 * an unknown document effect. Rejects when the claim ends first, so a draft
 * that was stopped is never taken as delivered; `onDelivered` runs in the same
 * step as the last check of that. Exported for direct use in tests.
 */
export const settleIssuedDraft = async (
  browserCalls: DraftBrowserCalls,
  call: { readonly toolCallId: string; readonly input: unknown },
  prepareOutput: (
    signal: AbortSignal,
  ) => Promise<DraftPetrinautExperimentOutput>,
  onDelivered: () => void,
) => {
  const issued = await browserCalls.claim({
    ...call,
    toolName: brunchTools.draftPetrinautExperiment,
  });
  try {
    await issued.submit(await prepareOutput(issued.signal));
    issued.signal.throwIfAborted();
  } catch (error) {
    await issued.fail("failed").catch(() => {});
    throw error;
  } finally {
    issued.release();
  }
  onDelivered();
};

/**
 * The website-owned card for a Brunch-drafted experiment. It prepares the
 * proposal against the live model, tells Brunch it is drafted (not run), and
 * lets the person Run or Dismiss it. Run reuses the stock experiment host, so
 * records, the active indicator and the Experiments view behave as shipped.
 * Only View experiment navigates; drafts stay in this editor's memory.
 */
export const createBrunchDraftExperimentInteractiveTool = ({
  browserCalls,
  readTitle,
  handle,
  readDraftAuthority,
  owner,
}: {
  browserCalls: DraftBrowserCalls;
  readTitle: () => string;
  handle: Pick<PetrinautDocHandle, "doc">;
  /** Whom the session issues calls to: the actor, endpoint and conversation. */
  owner: string;
  readDraftAuthority: (toolCallId: string) => Promise<string>;
}) =>
  definePetrinautAiInteractiveTool<
    DraftPetrinautExperimentInput,
    DraftPetrinautExperimentOutput
  >({
    toolName: brunchTools.draftPetrinautExperiment,
    placement: "card",
    inputParser: draftPetrinautExperimentInputSchema,
    outputParser: draftPetrinautExperimentOutputSchema,
    component: (props) => (
      <WithBrunchEditorApi>
        {(api) => (
          <BrunchDraftExperimentWidget
            {...props}
            api={api}
            claimAndSubmit={(prepareOutput, onDelivered) =>
              settleIssuedDraft(
                browserCalls,
                { toolCallId: props.toolCallId, input: props.args },
                prepareOutput,
                onDelivered,
              )
            }
            readTitle={readTitle}
            handle={handle}
            readDraftAuthority={readDraftAuthority}
            owner={owner}
          />
        )}
      </WithBrunchEditorApi>
    ),
  });
