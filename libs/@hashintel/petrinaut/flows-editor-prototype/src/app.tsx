import { ReactFlowProvider } from "@xyflow/react";
import { useEffect, useRef, useState } from "react";

import {
  Button,
  Icon,
  Menu,
  PortalContainerContext,
  SegmentedControl,
  type IconName,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { AddNodePicker } from "./add-node-picker";
import { AllRuns } from "./all-runs";
import { archiveCopy, ConfirmDialog, useConfirmTake } from "./confirm-dialog";
import { restoreVersion, updateDocument, useAppState } from "./app-store";
import { Briefing, markBriefingSeen, TaskCard } from "./briefing";
import { FlowCanvas } from "./canvas";
import { EditorContext, type EditorUi } from "./editor-context";
import { useFlowTriggersFor } from "./flow-triggers";
import {
  ForEachInstanceScope,
  forEachSwitchTake,
  ForEachTopSwitch,
} from "./foreach-switch";
import {
  HistoryContext,
  RunStepPanel,
  useHistory,
  useRunKeys,
} from "./history-view";
import { HashShellStrip } from "./hash-shell";
import { LeftPanel } from "./left-panel";
import { LoadingCanvas, LoadingMask, loadingOn } from "./loading-state";
import { syncViewer, viewerHideRun, viewerReadOnly } from "./viewer-mode";
import { mockRuns } from "./mock-runs";
import { needsReviewTake, ReviewSide } from "./needs-review";
import { ReviewR2Side } from "./needs-review-r2";
import { FixPanel, markStyle, PropertiesPanel } from "./properties-panel";
import { statusColor } from "./status-colors";
import { navigate, routePath, setQuery, useLocation } from "./router";
import { RunForm } from "./run-dialogs";
import { stepMarkOf } from "./run-history";
import { RunLogPanel } from "./run-log-panel";
import { RunTopBar, runBackTake } from "./run-top-bar";
import { validateDocument } from "./shapes";
import { findTask, newSession, type TaskSession, writeSession } from "./tasks";
import { FlowToolbar, isTyping, organize } from "./toolbar";
import { ToggleableTextInput } from "./ds-parts/toggleable-text-input";
import { Toast } from "./ds-parts/toast";
import {
  DraftSaveNote,
  PublishButton,
  VersionBanner,
  ClashBanner,
  clashOf,
  ViewerBanner,
  VersionButton,
} from "./versions";

import { type EditorDocument, findStep, removeStep, START_ID, stepLabel } from "./document";
import { deleteUsedTake, namedToastText, type StepUse, stepsUsing, usedDialogBody } from "./step-delete";
import { getCatalogEntry, inputLabels } from "./catalog";

const rootStyle = css({
  position: "relative",
  display: "flex",
  height: "[100vh]",
  width: "[100vw]",
  backgroundColor: "neutral.bgSolid.surface",
  fontFamily: "body",
  color: "neutral.fg.heading",
});

/** Everything right of the HASH sidebar strip: the top bar over the panels and canvas. */
const workspaceStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minWidth: "[0]",
});

/** The DS topBar on ↳ Current: 64 px, 16 px in, near-white, a faint hairline under it. */
const topBarStyle = css({
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: "3",
  height: "[64px]",
  paddingX: "4",
  backgroundColor: "neutral.bgSolid.min.hover",
  borderBottomWidth: "thin",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.bd.subtle",
  flexShrink: 0,
  "&[data-hide-run] [data-run-action]": { display: "none" },
});

/** The breadcrumb's back button: 24 px, white, a hairline and 6 px corners, a 12 px arrow. */
const backStyle = css({
  "&[class]": {
    width: "[28px]",
    height: "[28px]",
    minWidth: "[28px]",
    padding: "[0]",
    justifyContent: "center",
    backgroundColor: "neutral.bgSolid.min",
    borderWidth: "thin",
    borderStyle: "solid",
    borderColor: "neutral.bd.solid",
    borderRadius: "lg",
    color: "neutral.fg.heading",
  },
  "&[class] svg": { width: "[16px]", height: "[16px]" },
});

/** The flow title: renamed in place (Aakarsh, 4 Nov: Attio's pattern, no pen). */
const FlowTitle = ({
  name,
  onRename,
}: {
  name: string;
  onRename: (name: string) => void;
}) =>
  viewerReadOnly ? (
    <span
      className={css({
        paddingX: "[8px]",
        minWidth: "[0]",
        maxWidth: "[480px]",
        textStyle: "sm",
        fontWeight: "medium",
        color: "neutral.fg.heading",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      })}
    >
      {name}
    </span>
  ) : (
    <ToggleableTextInput value={name} onSave={onRename} label="Flow name" />
  );

/** Editor | History (3 Nov): the DS SegmentedControl at md, centred in the top bar (x 42 to 1440). */
const viewSwitchStyle = css({
  display: "flex",
  position: "absolute",
  top: "[50%]",
  left: "[50%]",
  transform: "[translate(-50%, -50%)]",
});

/**
 * DS gap: code's SegmentedControl md is 34 px with 10 px item padding; Figma's md is 32 px with 6 px. These two
 * variables bring it to Figma's size: 28 px items, 6 px in.
 */
const viewSwitchSizeStyle = css({
  "&[class]": { "--sc-item-px": "6px", "--form-padding-y": "3px" },
});

/** The top bar's 32 px bordered buttons (Run and ⋮), as the DS IconButton draws them. */
const barButtonStyle = css({
  "&[class]": {
    height: "[28px]",
    backgroundColor: "neutral.bgSolid.min",
    borderWidth: "thin",
    borderStyle: "solid",
    borderColor: "neutral.bd.solid",
    borderRadius: "lg",
    color: "neutral.fg.muted",
  },
  "&[class]:hover": { backgroundColor: "neutral.bgSolid.surface.hover" },
});

/** Simulate (J4.4): the DS outline sm button, its label muted, after Start's 14 px grey play tile. */
const simulateStyle = css({
  // Only while usable: disabled (simulate-scope UNAVAILABLE) keeps the DS's faint disabled look.
  "&[class]:not(:disabled)": { color: "neutral.fg.heading" },
});

const squareStyle = css({
  "&[class]": {
    width: "[28px]",
    minWidth: "[28px]",
    padding: "[0]",
    justifyContent: "center",
  },
});

export const Editor = ({
  initialDocument,
  initialUi,
  showBriefing = false,
  initialTaskId = null,
  onBack,
  onArchive,
  flowId,
  opened,
}: {
  /** A routed flow (`/flows/:flowId`): its document lives in the app store, and the URL says which run is open. */
  flowId?: string;
  /** From the URL: History's run list (`runId: null`) or one run; nothing in the editor. */
  opened?: EditorUi["history"];
  initialDocument: EditorDocument;
  initialUi: EditorUi;
  showBriefing?: boolean;
  initialTaskId?: number | null;
  /** Back to the flows list, handing it the flow as it is now. */
  onBack?: (document: EditorDocument) => void;
  /** ⋮ › Archive: the flow leaves the list. */
  onArchive?: (document: EditorDocument) => void;
}) => {
  syncViewer(flowId);
  const appState = useAppState();
  const stored = flowId
    ? appState.flows.find((flow) => flow.id === flowId)?.document
    : undefined;
  const [localDocument, setLocalDocument] = useState(initialDocument);
  const draftDocument = stored ?? localDocument;
  const [uiState, setUiState] = useState(initialUi);
  const location = useLocation();
  // edit-clash: ?clash=draft|refused (versions.tsx).
  const clash = clashOf(location.query);
  const simulateOn = location.query.get("simulate") === "on";
  // `?version=N` opens that published version read-only: the flow as it was published, when it kept a snapshot.
  const viewedVersion = Number(location.query.get("version"));
  const viewedFlowVersion = flowId
    ? appState.flows.find((flow) => flow.id === flowId)?.meta.version
    : undefined;
  // A past version is read-only: no edit reaches the draft until Restore.
  const readingPast =
    viewedFlowVersion !== undefined &&
    viewedFlowVersion.published.some((entry) => entry.n === viewedVersion) &&
    !(
      viewedFlowVersion.state === "live" &&
      viewedFlowVersion.current === viewedVersion
    );
  const setDocumentState = (
    update: (current: EditorDocument) => EditorDocument,
  ) => {
    if (readingPast || viewerReadOnly) {
      return;
    }
    if (flowId) {
      updateDocument(flowId, update);
    } else {
      setLocalDocument(update);
    }
  };
  const viewedSnapshot = flowId
    ? appState.flows
        .find((flow) => flow.id === flowId)
        ?.meta.version.published.find((entry) => entry.n === viewedVersion)?.document
    : undefined;
  const document = viewedSnapshot ?? draftDocument;
  const urlStep = location.query.get("step");
  // Back and Forward: the step in the URL is the step selected.
  const href = `${location.pathname}${location.search}`;
  const [seenHref, setSeenHref] = useState(href);
  if (flowId && href !== seenHref) {
    setSeenHref(href);
    if (urlStep !== uiState.selectedId) {
      setUiState((current) => ({
        ...current,
        selectedId: urlStep,
        selectedIds: urlStep ? [urlStep] : [],
      }));
    }
  }
  // The selected step goes into the URL (no new history entry), so a reload keeps it.
  const selectedId = uiState.selectedId;
  useEffect(() => {
    if (flowId) {
      setQuery("step", selectedId);
    }
  }, [flowId, selectedId]);
  const ui: EditorUi = flowId
    ? {
        ...uiState,
        history: opened ?? null,
        runLog: location.query.get("panel") === "log" ? true : uiState.runLog,
      }
    : uiState;
  const [mode, setMode] = useState<"select" | "hand">("select");
  const [briefingOpen, setBriefingOpen] = useState(showBriefing);
  const [session, setSession] = useState<TaskSession | null>(() => {
    if (!findTask(initialTaskId)) {
      return null;
    }
    const started = newSession(initialTaskId!);
    writeSession(started);
    return started;
  });

  // Silent success detection: the first moment the flow does the job is written to the log, never shown. It only
  // syncs to storage, so the session in state stays as it is.
  const goalReachedAt = useRef<string | null>(null);
  useEffect(() => {
    if (!session || session.doneAt || goalReachedAt.current) {
      return;
    }
    if (findTask(session.taskId)?.grade(document) === "complete") {
      const at = new Date().toISOString();
      goalReachedAt.current = at;
      writeSession({
        ...session,
        goalReachedAt: at,
        events: [...session.events, { type: "goal reached", at }],
      });
    }
  }, [document, session]);

  const finishTask = () => {
    if (!session) {
      return;
    }
    const at = new Date().toISOString();
    const reached = goalReachedAt.current;
    const next: TaskSession = {
      ...session,
      ...(reached ? { goalReachedAt: reached } : {}),
      doneAt: at,
      grade: findTask(session.taskId)?.grade(document) ?? "fail",
      events: [
        ...session.events,
        ...(reached ? [{ type: "goal reached" as const, at: reached }] : []),
        { type: "done clicked", at },
      ],
    };
    writeSession(next);
    setSession(next);
  };

  const reopenBriefing = () => {
    if (session && !session.doneAt) {
      const next: TaskSession = {
        ...session,
        events: [
          ...session.events,
          { type: "briefing reopened", at: new Date().toISOString() },
        ],
      };
      writeSession(next);
      setSession(next);
    }
    setBriefingOpen(true);
  };
  const portalRef = useRef<HTMLDivElement>(null);
  const addNodeRef = useRef<HTMLButtonElement>(null);
  const runRef = useRef<HTMLSpanElement>(null);
  const canvasControls = useRef<{
    fitView: () => void;
    zoom: (by: number) => void;
  } | null>(null);

  const history = useHistory(flowId, ui.history, setUiState);
  // Versions (V0–V7): the routed flow's draft and published versions; `?version=4` opens v4 read-only (V6).
  const version = flowId
    ? appState.flows.find((flow) => flow.id === flowId)?.meta.version
    : undefined;
  const asked = Number(location.query.get("version"));
  const viewingVersion =
    version?.published.some((entry) => entry.n === asked) &&
    !(version.state === "live" && version.current === asked)
      ? asked
      : null;
  const [notice, setNotice] = useState<string | null>(null);
  // Recovery (ledger L1019): a toast with Undo for a deleted step or an added Find entities step; Cmd+Z and
  // Cmd+Shift+Z / Cmd+Y do the same. One step back, for these two actions only.
  const [undoToast, setUndoToast] = useState<{ text: string; onUndo: () => void } | null>(null);
  const recovery = useRef<{ undo?: () => void; redo?: () => void }>({});
  const [deleteAsk, setDeleteAsk] = useState<{ ids: string[]; uses: StepUse[] } | null>(null);
  const deleteUsed = deleteUsedTake(location.query);
  const announce = (text: string, before: EditorDocument, after?: EditorDocument) => {
    const steps: { undo?: () => void; redo?: () => void } = {};
    steps.undo = () => {
      setDocumentState(() => before);
      recovery.current = after ? { redo: steps.redo } : {};
      setUndoToast(null);
    };
    steps.redo = () => {
      if (after) {
        setDocumentState(() => after);
      }
      recovery.current = { undo: steps.undo };
    };
    recovery.current = { undo: steps.undo };
    setUndoToast({ text, onUndo: () => steps.undo?.() });
  };
  const clearSelection = (ids: string[]) =>
    setUiState((current) => ({
      ...current,
      canvasMenu: null,
      selectedId: ids.includes(current.selectedId ?? "") ? null : current.selectedId,
      selectedIds: (current.selectedIds ?? []).filter((id) => !ids.includes(id)),
    }));
  const performDelete = (ids: string[], text: string | null) => {
    const before = document;
    const after = ids.reduce((next, id) => removeStep(next, id), before);
    setDocumentState(() => after);
    clearSelection(ids);
    if (text) {
      announce(text, before, after);
    }
  };
  /** One step goes at once with a toast (or asks first when others use it); several ask first. */
  const deleteSteps = (requested: string[]) => {
    const ids = [...new Set(requested)].filter((id) => id !== START_ID && findStep(document, id));
    if (ids.length === 0) {
      return;
    }
    if (ids.length > 1) {
      setDeleteAsk({ ids, uses: [] });
      return;
    }
    const uses = stepsUsing(document, ids);
    if (uses.length > 0 && deleteUsed === "ask") {
      setDeleteAsk({ ids, uses });
      return;
    }
    performDelete(ids, deleteUsed === "named" ? namedToastText(uses) : "Step deleted");
  };
  useEffect(() => {
    if (viewerReadOnly) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || isTyping(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey && recovery.current.undo) {
        event.preventDefault();
        recovery.current.undo();
        setUndoToast(null);
      } else if (((key === "z" && event.shiftKey) || key === "y") && recovery.current.redo) {
        event.preventDefault();
        recovery.current.redo();
        setUndoToast(null);
      }
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, []);
  // ?confirm=dialog: ⋮ › Archive asks first.
  const confirmTake = useConfirmTake();
  const [archiveAsk, setArchiveAsk] = useState(false);
  const archive = () => (onArchive ?? onBack)?.(document);
  const liveRunId =
    history?.runs.find((run) => run.kind === "live" && !run.stopped)?.id ??
    null;
  // J6: History for a flow with runs. Without them (every other flow), History opens the older mock run view.
  const inHistory = Boolean(history && ui.history);
  const openRun = inHistory ? history?.run : null;
  useRunKeys(history, Boolean(openRun));
  // Esc with a step selected clears the selection, in the editor and in a run; with nothing selected it does nothing.
  const hasSelection =
    Boolean(ui.selectedId) || (ui.selectedIds?.length ?? 0) > 0;
  const escapeBusy = Boolean(ui.picker || ui.openField || ui.canvasMenu);
  useEffect(() => {
    if (!hasSelection || escapeBusy) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        isTyping(event.target) ||
        globalThis.document.querySelector(
          "[role=menu], [role=dialog], [role=listbox]",
        )
      ) {
        return;
      }
      setUiState((current) => ({
        ...current,
        selectedId: null,
        selectedIds: [],
      }));
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  }, [hasSelection, escapeBusy]);
  const runs = mockRuns(document);
  const latestRun = runs[0];
  const viewedRun = ui.viewRunId
    ? runs.find((run) => run.id === ui.viewRunId)
    : undefined;
  const showingRun = Boolean(viewedRun) || ui.run === true;
  const validation = validateDocument(document);
  const errorCount =
    validation.flowLevel.filter((diagnostic) => diagnostic.severity === "error")
      .length +
    [...validation.byStep.values()]
      .flat()
      .filter((diagnostic) => diagnostic.severity === "error").length +
    validation.incomplete.size;
  const mockCount = validation.mockFields.size;
  // V5: the steps that keep the draft from running (each counted once), plus flow-level errors.
  const problemCount =
    new Set([
      ...[...validation.byStep.entries()]
        .filter(([, diagnostics]) =>
          diagnostics.some((diagnostic) => diagnostic.severity === "error"),
        )
        .map(([stepId]) => stepId),
      ...validation.incomplete,
    ]).size +
    validation.flowLevel.filter((diagnostic) => diagnostic.severity === "error")
      .length;
  // A missing required input reads "<field label> is empty", the label the step panel shows; other kinds keep the
  // diagnostic's own text.
  const reasonOf = (
    diagnostic: { code?: string; message: string },
    step: NonNullable<ReturnType<typeof findStep>>["step"],
  ) => {
    const inputName = /Required input "([^"]+)"/.exec(diagnostic.message)?.[1];
    if (diagnostic.code !== "missingInput" || !inputName || step.kind !== "action") {
      return diagnostic.message;
    }
    const input = getCatalogEntry(step.actionDefinitionId)?.inputs.find(
      (candidate) => candidate.name === inputName,
    );
    const label =
      inputLabels[`${step.actionDefinitionId}.${inputName}`] ?? input?.label;
    return label ? `${label} is empty` : diagnostic.message;
  };
  // The steps Run lists when it can't start (missing-broken-run c): each once, with its first error.
  const toFix = [...validation.byStep.entries()].flatMap(([stepId, diagnostics]) => {
    const error = diagnostics.find((diagnostic) => diagnostic.severity === "error");
    const found = error ? findStep(document, stepId) : undefined;
    if (!error || !found) {
      return [];
    }
    const entry =
      found.step.kind === "action"
        ? getCatalogEntry(found.step.actionDefinitionId)
        : undefined;
    return [
      {
        stepId,
        title: stepLabel(found.step),
        icon: (found.step.kind === "for-each" ? "rotate" : (entry?.icon ?? "cube")) as IconName,
        message: reasonOf(error, found.step),
      },
    ];
  });
  // A text field that still reads a deleted step's output: "Body: Read supplier name no longer exists".
  for (const [key, parts] of Object.entries(document.templates)) {
    const [stepId = "", inputName = ""] = key.split(".");
    const found = findStep(document, stepId);
    const gone = parts.find(
      (part) =>
        part.kind === "ref" &&
        part.source.kind === "step-output" &&
        !findStep(document, part.source.stepId),
    );
    if (!found || !gone || gone.kind !== "ref" || gone.source.kind !== "step-output") {
      continue;
    }
    const goneLabel =
      document.removedLabels?.[gone.source.stepId] ?? gone.source.stepId;
    const message = `${inputName.charAt(0).toUpperCase()}${inputName.slice(1)}: ${goneLabel} no longer exists`;
    const existing = toFix.find((item) => item.stepId === stepId);
    if (!existing) {
      const entry =
        found.step.kind === "action"
          ? getCatalogEntry(found.step.actionDefinitionId)
          : undefined;
      toFix.push({
        stepId,
        title: stepLabel(found.step),
        icon: (entry?.icon ?? "cube") as IconName,
        message,
      });
    }
  }
  // J4.4: Run only when the flow can be started by hand: manual runs are on in its Triggers panel.
  const triggers = useFlowTriggersFor(
    document,
    ui.triggerSwitches,
    flowId ?? document.name,
  );
  const hasManualStart = triggers.manual;
  const toEditor = () => {
    if (flowId) {
      navigate(routePath({ page: "editor", flowId }));
    }
    setUiState((current) => ({
      ...current,
      history: null,
      viewRunId: null,
      run: false,
      runLog: current.runLog === undefined ? undefined : false,
      selectedId: null,
      selectedIds: [],
    }));
  };
  const allMessages = [
    ...validation.flowLevel.map((diagnostic) => diagnostic.message),
    ...[...validation.byStep.values()]
      .flat()
      .map((diagnostic) => diagnostic.message),
  ];

  const context = {
    document,
    setDocument: (update: (current: EditorDocument) => EditorDocument) =>
      setDocumentState(update),
    ui,
    setUi: (update: (current: EditorUi) => EditorUi) => setUiState(update),
    validation,
    deleteSteps,
    announce,
  };

  return (
    <PortalContainerContext value={portalRef}>
      <EditorContext value={context}>
        <HistoryContext value={history}>
          <div
            ref={portalRef}
            className={`${rootStyle} petrinaut-root`}
            data-run-tiles={
              ui.history &&
              new URLSearchParams(globalThis.location.search).get(
                "runtiles",
              ) === "neutral"
                ? true
                : undefined
            }
          >
            <HashShellStrip />
            <div className={workspaceStyle}>
              <header
                className={topBarStyle}
                data-hide-run={(viewerReadOnly && viewerHideRun) || undefined}
              >
                {openRun && history ? (
                  <RunTopBar
                    variant={1}
                    back={runBackTake(location.query)}
                    take={2}
                    onFlows={onBack ? () => onBack(document) : undefined}
                    forEachSwitch={
                      forEachSwitchTake(location.query) === "top" ? (
                        <ForEachTopSwitch />
                      ) : undefined
                    }
                    history={history}
                    flowName={document.name}
                    onEditor={toEditor}
                    onSimulate={() => {
                      if (viewerReadOnly) {
                        return;
                      }
                      toEditor();
                      setUiState((current) => ({ ...current, runOpen: true }));
                    }}
                  />
                ) : (
                  <>
                    <div
                      className={css({
                        display: "flex",
                        alignItems: "center",
                        gap: "3",
                        flex: "1",
                        minWidth: "[0]",
                      })}
                    >
                      {
                        <>
                            <Button
                              size="sm"
                              variant="ghost"
                              iconName="arrowLeft"
                              className={backStyle}
                              aria-label="Back to flows"
                              tooltip="Back to flows"
                              disabled={!onBack}
                              onClick={() => onBack?.(document)}
                            />
                          <FlowTitle
                            name={document.name}
                            onRename={(name) => {
                              setDocumentState((current) => ({
                                ...current,
                                name,
                              }));
                            }}
                          />
                          {version ? (
                            <VersionButton
                              version={version}
                              viewing={viewingVersion}
                            />
                          ) : null}
                          {version && viewingVersion === null ? (
                            <DraftSaveNote document={document} />
                          ) : null}
                        </>
                      }
                    </div>
                    {/*
                  History is selected on All runs and the older run view. Inside a J6 run the top bar is minimal
                  (Aakarsh, 4 Nov): no switch; All runs and Return to editor are the ways back.
                */}
                    <div
                      className={viewSwitchStyle}
                    >
                      <SegmentedControl<"editor" | "history">
                        size="md"
                        className={viewSwitchSizeStyle}
                        aria-label="Flow view"
                        items={[
                          { value: "editor", label: "Editor" },
                          {
                            value: "history",
                            label: "Logs",
                            disabled: latestRun === undefined,
                          },
                        ]}
                        value={showingRun || inHistory ? "history" : "editor"}
                        onChange={(view) =>
                          history
                            ? view === "history"
                              ? history.open(null)
                              : toEditor()
                            : setUiState((current) => ({
                                ...current,
                                ...(view === "history"
                                  ? {
                                      viewRunId: latestRun?.id ?? null,
                                      selectedId: null,
                                      selectedIds: [],
                                      picker: null,
                                      openField: null,
                                    }
                                  : { viewRunId: null, run: false }),
                              }))
                        }
                      />
                    </div>
                    <div
                      className={css({
                        flex: "1",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        gap: "2",
                      })}
                    >
                      {/* T1 (4 Nov): Simulate, Run, Publish, ⋮. */}
                      <>
                        {/* Simulate: a dry run without the trigger. Its form opens under it. */}
                        {viewerReadOnly ? null : (
                          <span
                            ref={runRef}
                            className={css({ display: "inline-flex" })}
                          >
                            <Button
                              size="sm"
                              variant="subtle"
                              tone="neutral"
                              className={simulateStyle}
                              iconName="flask"
                              // simulate-scope UNAVAILABLE (30 Nov; lead call 1 Dec): shown but not usable, no tooltip,
                              // until the simulation spec exists. `?simulate=on` brings back the dry-run form.
                              disabled={!simulateOn}
                              tooltip={
                                !simulateOn
                                  ? undefined
                                  : errorCount > 0
                                  ? allMessages.slice(0, 6).join(" · ") ||
                                    "Some steps are not set up yet"
                                  : mockCount > 0
                                    ? `The engine's validator finds no errors, but ${mockCount} fields hold values it can't represent yet.`
                                    : "The engine's validator finds no errors"
                              }
                              onClick={() =>
                                setUiState((current) => ({
                                  ...current,
                                  runOpen: true,
                                }))
                              }
                            >
                              Simulate
                            </Button>
                          </span>
                        )}
                        {/*
                    T1 (4 Nov) always has Run. It starts a live run and opens it; it is off while manual runs are off
                    in the flow's Triggers panel (the 14 Oct rule was "Run only when a manual start is allowed").
                  */}
                        {/* missing-broken-run c (13 Nov): with something to fix, Run opens the list of it; a pick
                            selects the step. */}
                        {viewerReadOnly && viewerHideRun ? null : hasManualStart &&
                          toFix.length > 0 ? (
                          <Menu
                            position="bottom-end"
                            className={css({ minWidth: "[280px]" })}
                            items={[
                              {
                                id: "to-fix",
                                label: `${toFix.length} to fix`,
                                items: toFix.map((item) => ({
                                  id: item.stepId,
                                  text: item.title,
                                  icon: item.icon,
                                  description: (
                                    <span className={css({ display: "inline-flex", alignItems: "center", gap: "1.5" })}>
                                      <span
                                        className={markStyle}
                                        style={{ color: statusColor.failed }}
                                      >
                                        <Icon name="error" size="xs" />
                                      </span>
                                      {item.message}
                                    </span>
                                  ),
                                  onClick: () =>
                                    setUiState((current) => ({
                                      ...current,
                                      selectedId: item.stepId,
                                      selectedIds: [item.stepId],
                                      triggerId: null,
                                    })),
                                })),
                              },
                            ]}
                            trigger={
                              <Button
                                size="sm"
                                variant="subtle"
                                tone="neutral"
                                className={simulateStyle}
                                iconName="play"
                              >
                                Run
                              </Button>
                            }
                          />
                        ) : (
                        <Button
                          size="sm"
                          variant="subtle"
                          tone="neutral"
                          className={simulateStyle}
                          iconName="play"
                          disabled={!hasManualStart}
                          tooltip={
                            hasManualStart
                              ? "Start a run now"
                              : "Manual runs are off for this flow. Turn them on in Triggers."
                          }
                          onClick={() => history?.start()}
                        >
                          Run
                        </Button>
                        )}
                        {viewerReadOnly ? null : version ? (
                          <PublishButton
                            flowId={flowId}
                            version={version}
                            problems={problemCount}
                            toFixCount={toFix.length}
                            onFix={() =>
                              setUiState((current) => ({
                                ...current,
                                selectedId: null,
                                selectedIds: [],
                                triggerId: null,
                                fixOpen: true,
                              }))
                            }
                            viewing={viewingVersion}
                            liveRun={liveRunId}
                          />
                        ) : (
                          <Button size="sm" variant="solid" tone="neutral">
                            Publish
                          </Button>
                        )}
                        {/* J0.12 (2 Nov): flows are archived, never deleted, so ⋮ holds Archive only. */}
                        {viewerReadOnly ? null : (
                        <Menu
                          position="bottom-end"
                          className={css({ minWidth: "[208px]" })}
                          items={[
                            {
                              id: "archive",
                              text: "Archive",
                              onClick: () =>
                                confirmTake === "dialog"
                                  ? setArchiveAsk(true)
                                  : archive(),
                            },
                          ]}
                          trigger={
                            <Button
                              size="sm"
                              variant="ghost"
                              iconName="ellipsisVertical"
                              className={cx(barButtonStyle, squareStyle)}
                              aria-label="More"
                            />
                          }
                        />
                        )}
                      </>
                    </div>
                  </>
                )}
              </header>
              {notice ? (
                <Toast text={notice} onDone={() => setNotice(null)} />
              ) : null}
              {undoToast ? (
                <Toast
                  key={undoToast.text}
                  text={undoToast.text}
                  action="Undo"
                  onAction={undoToast.onUndo}
                  onDone={() => setUndoToast(null)}
                />
              ) : null}
              {deleteAsk ? (
                <ConfirmDialog
                  title={
                    deleteAsk.ids.length > 1
                      ? `Delete ${deleteAsk.ids.length} steps?`
                      : `Delete ${stepLabel(findStep(document, deleteAsk.ids[0]!)!.step)}?`
                  }
                  body={
                    deleteAsk.uses.length > 0
                      ? usedDialogBody(deleteAsk.uses)
                      : "Their connections go with them."
                  }
                  action={deleteAsk.ids.length > 1 ? `Delete ${deleteAsk.ids.length} steps` : "Delete step"}
                  onClose={() => setDeleteAsk(null)}
                  onConfirm={() => {
                    const ids = deleteAsk.ids;
                    setDeleteAsk(null);
                    performDelete(ids, ids.length === 1 ? "Step deleted" : null);
                  }}
                />
              ) : null}
              {archiveAsk ? (
                <ConfirmDialog
                  {...archiveCopy(document.name, triggers.items.length)}
                  plain
                  onClose={() => setArchiveAsk(false)}
                  onConfirm={() => {
                    setArchiveAsk(false);
                    archive();
                  }}
                />
              ) : null}
              <main
                className={css({
                  position: "relative",
                  display: "flex",
                  flex: "1",
                  minHeight: "[0]",
                })}
              >
                <ReactFlowProvider>
                  {inHistory && history && !openRun ? (
                    <AllRuns history={history} />
                  ) : null}
                  {openRun && history ? (
                    <LoadingMask list>
                      <LeftPanel
                        statusFor={(stepId) =>
                          stepMarkOf(history.steps?.[stepId], history.run, history.now)
                        }
                      />
                    </LoadingMask>
                  ) : inHistory ? null : (
                    <LoadingMask list>
                      <LeftPanel />
                    </LoadingMask>
                  )}
                  {/* The canvas and its floating parts, left of the docked panel (↳ Current: canvas, then a 420 panel). */}
                  <div
                    data-canvas-area
                    data-viewer-read-only={viewerReadOnly || undefined}
                    className={css({
                      position: "relative",
                      flex: "1",
                      minWidth: "[0]",
                      "&[data-viewer-read-only] [role=toolbar] [aria-label='Add node']": {
                        display: "none",
                      },
                    })}
                    style={
                      inHistory && !openRun ? { display: "none" } : undefined
                    }
                  >
                    {version &&
                    viewerReadOnly &&
                    viewingVersion === null &&
                    !inHistory ? (
                      <ViewerBanner version={version} />
                    ) : null}
                    {clash && !inHistory ? (
                      <ClashBanner clash={clash} flowId={flowId ?? null} />
                    ) : null}
                    {version && viewingVersion !== null && !inHistory ? (
                      <VersionBanner
                        version={version}
                        viewing={viewingVersion}
                        onRestore={
                          viewerReadOnly
                            ? undefined
                            : () => {
                                if (flowId) {
                                  restoreVersion(flowId, viewingVersion);
                                }
                                setQuery("version", null);
                                setNotice(
                                  `Restored v${viewingVersion} into the v${version.state === "draft" ? version.current : version.current + 1} draft`,
                                );
                              }
                        }
                      />
                    ) : null}
                    {loadingOn ? <LoadingCanvas /> : null}
                    <ForEachInstanceScope>
                      <FlowCanvas
                        flowId={flowId}
                        mode={mode}
                        onInit={(fitView, zoom) => {
                          canvasControls.current = { fitView, zoom };
                        }}
                      />
                    </ForEachInstanceScope>
                    <FlowToolbar
                      mode={mode}
                      onMode={setMode}
                      addNodeRef={addNodeRef}
                      pickerOpen={ui.picker?.anchor === "toolbar"}
                      onAddNode={() => {
                        if (viewerReadOnly) {
                          return;
                        }
                        setUiState((current) => ({
                          ...current,
                          picker: current.picker ? null : { anchor: "toolbar" },
                        }));
                      }}
                      onOrganize={() => {
                        setDocumentState((current) => organize(current));
                        setTimeout(() => canvasControls.current?.fitView(), 60);
                      }}
                    />
                    {inHistory || viewerReadOnly ? null : (
                      <AddNodePicker toolbarAnchor={addNodeRef} />
                    )}
                    {session ? (
                      <TaskCard
                        session={session}
                        onDone={finishTask}
                        onReopenBriefing={reopenBriefing}
                        onClose={() => setSession(null)}
                      />
                    ) : null}
                  </div>
                  {loadingOn ? null : inHistory ? (
                    openRun && history ? (
                      // A selected step shows its outputs; otherwise the run's log (minimal log, 4 Nov).
                      needsReviewTake?.startsWith("r2-") ? (
                        // ?needsreview=r2-1..r2-4: list, context and form at once (round 2, 9 Nov sync).
                        <ReviewR2Side>
                          {ui.selectedId ? (
                            <RunStepPanel history={history} />
                          ) : (
                            <RunLogPanel history={history} />
                          )}
                        </ReviewR2Side>
                      ) : (
                        <ReviewSide>
                          {ui.selectedId ? (
                            <RunStepPanel history={history} />
                          ) : (
                            <RunLogPanel history={history} />
                          )}
                        </ReviewSide>
                      )
                    ) : null
                  ) : viewingVersion === null ? (
                    ui.fixOpen && !ui.selectedId && toFix.length > 0 ? (
                      <FixPanel items={toFix} />
                    ) : viewerReadOnly ? (
                      <div
                        inert
                        data-viewer-disabled
                        className={css({
                          display: "flex",
                          alignSelf: "stretch",
                          opacity: "[0.6]",
                        })}
                      >
                        <PropertiesPanel />
                      </div>
                    ) : (
                      <PropertiesPanel />
                    )
                  ) : null}
                </ReactFlowProvider>
              </main>
            </div>
            {ui.runOpen && !viewerReadOnly ? <RunForm anchor={runRef} /> : null}
            {briefingOpen ? (
              <Briefing
                onClose={() => {
                  markBriefingSeen();
                  setBriefingOpen(false);
                }}
              />
            ) : null}
          </div>
        </HistoryContext>
      </EditorContext>
    </PortalContainerContext>
  );
};
