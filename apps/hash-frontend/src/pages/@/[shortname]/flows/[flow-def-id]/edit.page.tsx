import { ApolloError, useMutation } from "@apollo/client";
import { useRouter } from "next/router";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  entityIdFromComponents,
  extractWebIdFromEntityId,
} from "@blockprotocol/type-system";
import { LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { generateFlowEditorPath } from "@local/hash-isomorphic-utils/flows/frontend-paths";
import { isBlockedBySchedules } from "@local/hash-isomorphic-utils/flows/schedule-types";

import { useSnackbar } from "../../../../../components/hooks/use-snackbar";
import {
  archiveFlowDefinitionMutation,
  startFlowMutation,
  updateFlowDefinitionMutation,
} from "../../../../../graphql/queries/knowledge/flow.queries";
import { getLayoutWithSidebar } from "../../../../../shared/layout";
import { HEADER_HEIGHT } from "../../../../../shared/layout/layout-with-header/page-header";
import { useSidebarContext } from "../../../../../shared/layout/layout-with-sidebar/page-sidebar";
import { DsComponentsScope } from "../../../../shared/ds-components-scope";
import { NotFound } from "../../../../shared/not-found";
import {
  flowDefinitionsQuery,
  useFlowDefinitionToEdit,
} from "../../../../shared/use-flow-definitions";
import { useFlowSchedules } from "../../../../shared/use-flow-schedules";
import { useRouteNamespace } from "../../shared/use-route-namespace";
import { Canvas } from "./edit.page/canvas";
import { FlowNotEditable } from "./edit.page/flow-not-editable";
import { LeftPanel } from "./edit.page/left-panel";
import { LogsView } from "./edit.page/logs-view";
import { CanvasNotices, NetSwitch } from "./edit.page/net-switch";
import { EditorNetView } from "./edit.page/net-view";
import {
  generateRunViewPath,
  parseAsParam,
  parseRunParam,
  withAsParam,
} from "./edit.page/run-path";
import { RunView } from "./edit.page/run-view";
import { SaveBanners } from "./edit.page/save-banners";
import { findStep } from "./edit.page/shared/find-step";
import { toScheduleTriggerRow } from "./edit.page/shared/flow-triggers";
import { editorRunDataSources } from "./edit.page/shared/run-form";
import { sidePanelWidth } from "./edit.page/shared/side-panel";
import { useFlowRuns } from "./edit.page/shared/use-flow-runs";
import { StepPanel } from "./edit.page/step-panel";
import { TopBar } from "./edit.page/top-bar";
import {
  FlowChangedElsewhereError,
  FlowSaveRefusedError,
  useAutosavedFlowEditor,
} from "./edit.page/use-autosaved-flow-editor";
import { useIsNewStep } from "./edit.page/use-is-new-step";

import type {
  ArchiveFlowDefinitionMutation,
  ArchiveFlowDefinitionMutationVariables,
  StartFlowMutation,
  StartFlowMutationVariables,
  UpdateFlowDefinitionMutation,
  UpdateFlowDefinitionMutationVariables,
} from "../../../../../graphql/api-types.gen";
import type { NextPageWithLayout } from "../../../../../shared/layout";
import type { FlowDefinitionToEdit } from "../../../../shared/use-flow-definitions";
import type { CanvasHandle, CanvasSelection } from "./edit.page/canvas";
import type { FocusRequest } from "./edit.page/canvas/use-step-focus";
import type { FlowShape } from "./edit.page/run-path";
import type { FlowSchedules } from "./edit.page/shared/flow-triggers";
import type { StepPanelSubject } from "./edit.page/step-panel";
import type { FlowEditorView } from "./edit.page/top-bar";
import type { JsonObject } from "@blockprotocol/core";
import type { EntityId, EntityUuid } from "@blockprotocol/type-system";
import type { FlowInputValues } from "@local/hash-isomorphic-utils/flows/types";
import type { Viewport } from "@xyflow/react";

const editorHeight = `calc(100vh - ${HEADER_HEIGHT}px)`;

const editorBody = css({ display: "flex", flex: "1", minHeight: "0" });
const canvasArea = css({ position: "relative", flex: "1" });

/** Leave the viewer's saved sidebar preference intact when the editor closes. */
const useCollapsedSidebar = () => {
  const { setTemporaryOpen } = useSidebarContext();
  useEffect(() => {
    setTemporaryOpen(false);
    return () => setTemporaryOpen(undefined);
  }, [setTemporaryOpen]);
};

const isConflictError = (error: unknown) =>
  error instanceof ApolloError &&
  error.graphQLErrors.some(({ extensions }) => extensions.code === "CONFLICT");

/** The API's refusal of a definition, e.g. because it would stop the flow's active schedules from running. */
const getRefusal = (error: unknown) =>
  error instanceof ApolloError
    ? error.graphQLErrors.find(
        ({ extensions }) => extensions.code === "BAD_REQUEST",
      )
    : undefined;

const noSelection: CanvasSelection = {
  stepIds: [],
  start: false,
  trigger: null,
};

const FlowEditor = ({
  flowDefinitionEntityId,
  shortname,
  flow,
  reloadFlow,
}: {
  flowDefinitionEntityId: EntityId;
  /** The shortname of the web the flow is in, for the paths of its runs. */
  shortname: string;
  flow: FlowDefinitionToEdit;
  reloadFlow: () => Promise<FlowDefinitionToEdit | null>;
}) => {
  const router = useRouter();
  const { triggerSnackbar } = useSnackbar();

  const [updateFlowDefinition] = useMutation<
    UpdateFlowDefinitionMutation,
    UpdateFlowDefinitionMutationVariables
  >(updateFlowDefinitionMutation);

  const [startFlow] = useMutation<
    StartFlowMutation,
    StartFlowMutationVariables
  >(startFlowMutation);

  const [archiveFlowDefinition] = useMutation<
    ArchiveFlowDefinitionMutation,
    ArchiveFlowDefinitionMutationVariables
  >(archiveFlowDefinitionMutation);

  const {
    editor,
    status,
    saveRefusal,
    changedElsewhere,
    dismissChangedElsewhere,
    flush,
    discardUnsavedEdits,
  } = useAutosavedFlowEditor({
    flow,
    saveFlowDefinition: async (flowDefinition, expectedEditionId) => {
      try {
        const { data } = await updateFlowDefinition({
          variables: {
            flowDefinitionEntityId,
            expectedEditionId,
            /* A definition is plain JSON, but its types have no index signature to say so. */
            definition: flowDefinition as unknown as JsonObject,
          },
        });

        if (!data) {
          throw new Error("The flow wasn't saved");
        }

        return data.updateFlowDefinition.editionId;
      } catch (error) {
        if (isConflictError(error)) {
          throw new FlowChangedElsewhereError();
        }

        const refusal = getRefusal(error);

        throw refusal === undefined
          ? error
          : new FlowSaveRefusedError(refusal.message, {
              blockedBySchedules: isBlockedBySchedules(refusal.extensions),
            });
      }
    },
    reloadFlow,
    onLeftUnsaved: () => {
      triggerSnackbar.error(
        `Your latest edits to “${editor.getState().flowDefinition.name}” couldn't be saved`,
      );
    },
  });

  const editorState = useSyncExternalStore(editor.subscribe, editor.getState);
  const { flowDefinition } = editorState;

  const {
    schedulesByEntityUuid,
    loaded: schedulesLoaded,
    error: schedulesError,
  } = useFlowSchedules({ flowDefinitionEntityId });
  /* A flow isn't shown as having no schedules before that's known. */
  const schedules = useMemo(
    (): FlowSchedules =>
      schedulesLoaded
        ? Array.from(schedulesByEntityUuid.values(), toScheduleTriggerRow)
        : schedulesError
          ? "unavailable"
          : "loading",
    [schedulesByEntityUuid, schedulesLoaded, schedulesError],
  );

  /*
   * Replacing the editor after a conflict remounts the run form and the canvas, e.g. closing a run form filled in for
   * the flow as it was, and clears the selection.
   */
  const [session, setSession] = useState<{
    editor: typeof editor;
    key: number;
    selection: CanvasSelection;
    focusRequest: FocusRequest | null;
    viewport?: Viewport;
  }>({ editor, key: 0, selection: noSelection, focusRequest: null });

  if (session.editor !== editor) {
    setSession({
      editor,
      key: session.key + 1,
      selection: noSelection,
      focusRequest: null,
    });
  }

  const { selection, focusRequest } = session;
  const canvasRef = useRef<CanvasHandle>(null);
  const rememberViewport = useCallback(
    (viewport: Viewport) => {
      setSession((current) =>
        current.editor === editor
          ? { ...current, viewport, focusRequest: null }
          : current,
      );
    },
    [editor],
  );
  const setSelection = (nextSelection: CanvasSelection) =>
    setSession((current) => ({ ...current, selection: nextSelection }));

  const [selectedStepId] = selection.stepIds;
  const selectedCount =
    selection.stepIds.length +
    (selection.start ? 1 : 0) +
    (selection.trigger === null ? 0 : 1);
  /* Only one thing selected opens a panel. */
  const panelSubject: StepPanelSubject | null =
    selectedCount !== 1
      ? null
      : selection.trigger !== null
        ? { triggers: true }
        : selection.start
          ? { start: true }
          : /* A selection can briefly outlive its step, e.g. one just deleted: no panel then. */
            selectedStepId !== undefined &&
              findStep(flowDefinition.steps, selectedStepId)
            ? { stepId: selectedStepId }
            : null;

  /* For-each steps collapsed in the Steps tab and on the canvas. */
  const [collapsedStepIds, setCollapsedStepIds] = useState(
    () => new Set<string>(),
  );
  const toggleCollapsed = (stepId: string) =>
    setCollapsedStepIds((collapsed) => {
      const next = new Set(collapsed);

      if (!next.delete(stepId)) {
        next.add(stepId);
      }

      return next;
    });

  /* Selects one step and brings it into view on the canvas. A step in a collapsed for-each step isn't drawn, so the
   * for-each step is expanded first. */
  const selectAndFocusStep = (stepId: string) => {
    const collapsedParent = flowDefinition.steps.find(
      (step) =>
        step.kind === "for-each" &&
        collapsedStepIds.has(step.stepId) &&
        findStep(step.steps, stepId),
    );

    if (collapsedParent) {
      toggleCollapsed(collapsedParent.stepId);
    }

    setSession((current) => ({
      ...current,
      selection: { ...noSelection, stepIds: [stepId] },
      focusRequest: { stepId },
    }));
  };

  /* Selects Start and brings it into view on the canvas, as picking a step does. */
  const selectAndFocusStart = () =>
    setSession((current) => ({
      ...current,
      selection: { ...noSelection, start: true },
      focusRequest: { start: true },
    }));

  /* The web the flow is in, which the editor's path names. */
  const webId = extractWebIdFromEntityId(flowDefinitionEntityId);
  const getRunPath = (flowRunEntityId: EntityId, stepId?: string) =>
    generateRunViewPath({
      shortname,
      flowDefinitionEntityId,
      flowRunEntityId,
      stepId,
    });

  /* In the URL, so a view or a run can be linked to and Back returns to the one before. */
  const view: FlowEditorView = router.query.view === "logs" ? "logs" : "editor";
  const flowRunEntityId =
    view === "logs"
      ? parseRunParam(router.query.run, flowDefinitionEntityId)
      : null;
  const linkedStepId =
    flowRunEntityId && typeof router.query.step === "string"
      ? router.query.step
      : null;
  /* The flow's steps or its net. Going between Editor and Logs shows the steps. */
  const shape = parseAsParam(router.query.as);
  const showShape = (nextShape: FlowShape) => {
    const path = flowRunEntityId
      ? getRunPath(flowRunEntityId, linkedStepId ?? undefined)
      : generateFlowEditorPath({ shortname, flowDefinitionEntityId });

    void router.push(withAsParam(path, nextShape), undefined, {
      shallow: true,
    });
  };
  /* Another view closes the step's panel. */
  const { isNewStep, onRunTried } = useIsNewStep(
    editor,
    view === "editor" &&
      shape === "flow" &&
      panelSubject !== null &&
      "stepId" in panelSubject
      ? panelSubject.stepId
      : null,
  );
  /* As a run in Logs opens, so Back returns to the run shown before. It keeps the shape, e.g. to compare runs' nets. */
  const openRun = (runEntityId: EntityId) => {
    void router.push(withAsParam(getRunPath(runEntityId), shape), undefined, {
      shallow: true,
    });
  };

  /* A run starts the flow as saved, so the edits not saved yet are saved first. */
  const runFlow = async (flowInputs: FlowInputValues) => {
    if (!(await flush())) {
      throw new Error("Your latest edits couldn't be saved.");
    }

    const { data } = await startFlow({
      variables: {
        flowDefinitionEntityId,
        flowInputs,
        webId,
        dataSources: editorRunDataSources,
      },
    });

    if (!data) {
      throw new Error("The run didn't start.");
    }

    /* A run started from the net opens on the net. */
    const runPath = withAsParam(getRunPath(data.startFlow), shape);
    await router.push(runPath, undefined, { shallow: true });
  };

  const archiveFlow = async () => {
    /*
     * Saving first, so that no save is made after the flow is archived, which would be refused. Edits the API refused
     * can't be saved as they are, so they don't keep the flow from being archived, and are dropped once it is.
     */
    if (!(await flush({ acceptRefusedEdits: true }))) {
      throw new Error("Its latest edits couldn't be saved");
    }

    await archiveFlowDefinition({
      variables: { flowDefinitionEntityId },
      refetchQueries: [flowDefinitionsQuery],
      awaitRefetchQueries: true,
    });
    discardUnsavedEdits();
    await router.push("/flows");
  };

  const leave = async () => {
    if (!(await flush())) {
      return false;
    }

    void router.push("/flows");
    return true;
  };

  /* One read of the flow's runs for the Logs table and the run switcher, so they agree. */
  const { flowRuns, retry: retryFlowRuns } = useFlowRuns(
    view === "logs" ? flowDefinitionEntityId : null,
  );
  const showView = (nextView: FlowEditorView) => {
    const editorPath = generateFlowEditorPath({
      shortname,
      flowDefinitionEntityId,
    });

    void router.push(
      nextView === "logs" ? `${editorPath}?view=logs` : editorPath,
      undefined,
      { shallow: true },
    );
  };

  const leaveWithoutSaving = () => {
    discardUnsavedEdits();
    void router.push("/flows");
  };

  const saveRefusedReason = saveRefusal?.message ?? null;
  /* In every view, as an edit made in one can be refused, or overwritten, after another opens. */
  const saveBanners =
    saveRefusal !== null || changedElsewhere ? (
      <SaveBanners
        flowDefinitionEntityId={flowDefinitionEntityId}
        saveRefusal={saveRefusal}
        saving={status === "saving"}
        onSaveAgain={() => {
          void flush();
        }}
        changedElsewhere={changedElsewhere}
        onDismissChangedElsewhere={dismissChangedElsewhere}
      />
    ) : null;

  return (
    <DsComponentsScope
      sx={{ display: "flex", flexDirection: "column", height: editorHeight }}
    >
      <TopBar
        editorKey={session.key}
        webId={webId}
        shortname={shortname}
        editorState={editorState}
        flowDefinitionEntityId={flowDefinitionEntityId}
        view={view}
        flowRunEntityId={flowRunEntityId}
        flowRuns={flowRuns}
        onViewChange={showView}
        onOpenRun={openRun}
        onRunTried={onRunTried}
        onRename={editor.setName}
        saveStatus={status}
        saveRefusedReason={saveRefusedReason}
        onRetrySave={() => {
          void flush();
        }}
        onRun={runFlow}
        onArchive={archiveFlow}
        onLeave={leave}
        onLeaveWithoutSaving={leaveWithoutSaving}
      />
      {view === "logs" ? (
        flowRunEntityId ? (
          <RunView
            /* A link to another step of this run must reset its selection too. */
            key={`${flowRunEntityId}:${linkedStepId ?? ""}`}
            flowRunEntityId={flowRunEntityId}
            flowDefinitionEntityId={flowDefinitionEntityId}
            currentDefinition={flowDefinition}
            schedules={schedules}
            shape={shape}
            onShapeChange={showShape}
            notices={saveBanners}
            linkedStepId={linkedStepId}
            onBackToLogs={() => showView("logs")}
          />
        ) : (
          <LogsView
            flowRuns={flowRuns}
            notices={saveBanners}
            onRetry={retryFlowRuns}
            getRunPath={getRunPath}
            runner={{
              webId,
              editorState,
              saveRefusedReason,
              onRun: runFlow,
            }}
          />
        )
      ) : shape === "net" ? (
        <EditorNetView
          editorState={editorState}
          notices={saveBanners}
          flowDefinitionEntityId={flowDefinitionEntityId}
          onShapeChange={showShape}
          onShowStep={(stepId) => {
            showShape("flow");
            selectAndFocusStep(stepId);
          }}
        />
      ) : (
        <div className={editorBody}>
          <LeftPanel
            flowDefinition={flowDefinition}
            selectedStepIds={selection.stepIds}
            onStepClick={selectAndFocusStep}
            startSelected={selection.start}
            onStartClick={selectAndFocusStart}
            collapsedGroupIds={collapsedStepIds}
            onToggleGroup={toggleCollapsed}
            onCollapseAll={(stepIds) => setCollapsedStepIds(new Set(stepIds))}
            onAddStep={(actionDefinitionId) =>
              canvasRef.current?.addStepInView(actionDefinitionId)
            }
          />
          <div className={canvasArea}>
            <CanvasNotices coveredRight={panelSubject ? sidePanelWidth : 0}>
              {saveBanners}
            </CanvasNotices>
            <Canvas
              key={session.key}
              ref={canvasRef}
              editor={editor}
              initialViewport={session.viewport}
              onLeaveCanvas={rememberViewport}
              selectedStepIds={selection.stepIds}
              startSelected={selection.start}
              selectedTrigger={selection.trigger}
              onSelectionChange={setSelection}
              focusRequest={focusRequest}
              collapsedStepIds={collapsedStepIds}
              onToggleCollapsed={toggleCollapsed}
              coveredRight={panelSubject ? sidePanelWidth : 0}
              schedules={schedules}
            />
            <NetSwitch shape="flow" onShapeChange={showShape} />
            {panelSubject && (
              <StepPanel
                editor={editor}
                flowDefinitionEntityId={flowDefinitionEntityId}
                subject={panelSubject}
                isNewStep={isNewStep}
                schedules={schedules}
                onSelectStart={selectAndFocusStart}
                onSelectStep={selectAndFocusStep}
              />
            )}
          </div>
        </div>
      )}
    </DsComponentsScope>
  );
};

const EditorLoading = () => (
  <DsComponentsScope
    sx={{
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      height: editorHeight,
    }}
  >
    <LoadingSpinner size="lg" />
  </DsComponentsScope>
);

const FlowEditorLoader = ({
  flowDefinitionEntityId,
  shortname,
}: {
  flowDefinitionEntityId: EntityId;
  shortname: string;
}) => {
  const { flow, loading, reload } = useFlowDefinitionToEdit(
    flowDefinitionEntityId,
  );

  if (flow && !flow.userCanUpdate) {
    return <FlowNotEditable />;
  }

  if (flow) {
    return (
      <FlowEditor
        flowDefinitionEntityId={flowDefinitionEntityId}
        shortname={shortname}
        flow={flow}
        reloadFlow={reload}
      />
    );
  }

  return loading ? <EditorLoading /> : <NotFound />;
};

/** Edits a flow definition, saving each edit as it's made. */
const FlowEditorPage: NextPageWithLayout = () => {
  const { query } = useRouter();

  useCollapsedSidebar();

  /* The path has the uuid of the definition's entity, and its shortname names the web the definition is in. */
  const { loading, routeNamespace } = useRouteNamespace();

  if (!routeNamespace?.shortname) {
    return loading ? <EditorLoading /> : <NotFound />;
  }

  const flowDefinitionEntityId = entityIdFromComponents(
    routeNamespace.webId,
    query["flow-def-id"] as EntityUuid,
  );

  return (
    <FlowEditorLoader
      key={flowDefinitionEntityId}
      flowDefinitionEntityId={flowDefinitionEntityId}
      shortname={routeNamespace.shortname}
    />
  );
};

FlowEditorPage.getLayout = (page) =>
  getLayoutWithSidebar(page, { fullWidth: true, grayBackground: false });

export default FlowEditorPage;
