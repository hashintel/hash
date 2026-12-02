import { useMemo, useSyncExternalStore, type ComponentType } from "react";

import { brunchTools } from "@hashintel/brunch-agent";
import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  mutationActionInputSchemas,
  parseArcEndpointKey,
  parseArcId,
  updatePrunesReferences,
  type ArcEndpoint,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { useStore } from "@hashintel/petrinaut/ui/plugin";

import { parseHashSaveInput, type HashSaveOutcome } from "../../hash/save";
import {
  browserExecutedToolNames,
  browserExecutedTools,
  browserToolFacts,
  canonicalCallsOf,
} from "../../petrinaut/browser-executed-tools";
import {
  type DestructivePetrinautOperation,
  petrinautToolEffects,
} from "../../petrinaut/petrinaut-tool-effects";
import {
  definePetrinautAiInteractiveTool,
  type PetrinautAiInteractiveTool,
  type PetrinautAiInteractiveToolWidgetProps,
} from "../chat/ai-interactive-tool";
import {
  WithBrunchEditorApi,
  type BrunchEditorApi,
} from "../editor-api-plugin";

import type { InBandBrowserCallAdmission } from "../../client/tools/in-band-browser-call";
import type { ToolApprovalState } from "../../client/tools/tool-approval-state";

type BrunchMutationApprovalChoice = "allow" | "always-allow" | "deny";

type BrunchMutationApprovalDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "deny"; readonly reason: string };

type PendingApproval = {
  readonly toolName: string;
  readonly resolve: (decision: BrunchMutationApprovalDecision) => void;
  readonly removeAbortListener: () => void;
};

export interface BrunchMutationApprovalCoordinator {
  request(params: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly signal: AbortSignal;
  }): Promise<BrunchMutationApprovalDecision>;
  resolve(toolCallId: string, choice: BrunchMutationApprovalChoice): boolean;
  hasPending(toolCallId: string): boolean;
  /**
   * A refused call keeps its streamed input-available state until the refusal
   * output round-trips, so its part alone cannot tell it from an executing call.
   */
  approvalState(toolCallId: string): ToolApprovalState | null;
  /**
   * The calls waiting for a decision. A new set whenever a call enters or
   * leaves the approval gate, so rendering from it re-renders on every change.
   */
  getPendingSnapshot: () => ReadonlySet<string>;
  subscribe: (listener: () => void) => () => void;
  /** Settles waiting approvals as stopped and refuses new ones until reopened. */
  close(): void;
  /** React Strict Mode closes and reopens the coordinator of a mounted conversation. */
  open(): void;
}

const saveToolName = brunchTools.appSaveNet;

/**
 * What the host's own Save would do with the open document now: the title and
 * last saved time its card shows, and why an agent's save of `documentId`
 * can't start, if it can't.
 */
export interface BrunchDocumentSaveState {
  readonly title: string;
  /** When the open version was saved, or `null` when it never was. */
  readonly lastSavedTime: string | null;
  /** Why the save can't start now, or `null` when it can. */
  readonly refusal: string | null;
}

/** Reads the host's save state for the document an agent's save names. */
export type ReadBrunchDocumentSaveState = (
  documentId: string,
) => BrunchDocumentSaveState;

/**
 * The host's own Save, for its agent: what it would do now, and running it.
 * Brunch builds the agent's save, its card and its refusals from it.
 */
export interface BrunchHostSave {
  readonly read: ReadBrunchDocumentSaveState;
  /**
   * Runs the host's Save of the document `documentId` names, once the person
   * has approved it, and settles with its outcome. Rejects, settling
   * nothing, when `signal` aborts first.
   */
  readonly save: (
    documentId: string,
    signal: AbortSignal,
  ) => Promise<HashSaveOutcome>;
}

type ApprovalPolicy = {
  readonly canAlwaysAllow: boolean;
  readonly stoppedReason: string;
  readonly deniedReason: string;
};

const destructiveEditPolicy: ApprovalPolicy = {
  canAlwaysAllow: true,
  stoppedReason: "The destructive edit was stopped before approval.",
  deniedReason: "The user denied this destructive edit.",
};

/**
 * The person decides each time when work in progress becomes the version
 * others see, so Always allow never covers a save.
 */
const savePolicy: ApprovalPolicy = {
  canAlwaysAllow: false,
  stoppedReason: "The save was stopped before approval; nothing was saved.",
  deniedReason: "The user declined this save; nothing was saved.",
};

const policyFor = (toolName: string): ApprovalPolicy =>
  toolName === saveToolName ? savePolicy : destructiveEditPolicy;

const canAlwaysAllow = (toolName: string) => policyFor(toolName).canAlwaysAllow;

/** One ephemeral approval authority. Create once per mounted conversation. */
export const createBrunchMutationApprovalCoordinator =
  (): BrunchMutationApprovalCoordinator => {
    const pending = new Map<string, PendingApproval>();
    const refused = new Set<string>();
    const listeners = new Set<() => void>();
    let alwaysAllow = false;
    let closed = false;
    let pendingSnapshot: ReadonlySet<string> = new Set();
    const notify = () => {
      pendingSnapshot = new Set(pending.keys());
      listeners.forEach((listener) => listener());
    };
    const settle = (
      toolCallId: string,
      decision: BrunchMutationApprovalDecision,
    ) => {
      const approval = pending.get(toolCallId);
      if (!approval) return false;
      pending.delete(toolCallId);
      if (decision.decision === "deny") refused.add(toolCallId);
      approval.removeAbortListener();
      approval.resolve(decision);
      notify();
      return true;
    };

    return {
      request: ({ toolCallId, toolName, signal }) => {
        const stopped = {
          decision: "deny",
          reason: policyFor(toolName).stoppedReason,
        } as const;
        if (closed || signal.aborted) {
          refused.add(toolCallId);
          return Promise.resolve(stopped);
        }
        if (alwaysAllow && canAlwaysAllow(toolName))
          return Promise.resolve({ decision: "allow" });
        return new Promise((resolve) => {
          const onAbort = () => {
            settle(toolCallId, stopped);
          };
          signal.addEventListener("abort", onAbort, { once: true });
          pending.set(toolCallId, {
            toolName,
            resolve,
            removeAbortListener: () =>
              signal.removeEventListener("abort", onAbort),
          });
          notify();
        });
      },
      resolve: (toolCallId, choice) => {
        const approval = pending.get(toolCallId);
        if (!approval || closed) return false;
        if (choice === "always-allow") alwaysAllow = true;
        return settle(
          toolCallId,
          choice === "deny"
            ? {
                decision: "deny",
                reason: policyFor(approval.toolName).deniedReason,
              }
            : { decision: "allow" },
        );
      },
      hasPending: (toolCallId) => pending.has(toolCallId),
      approvalState: (toolCallId) =>
        pending.has(toolCallId)
          ? "awaiting"
          : refused.has(toolCallId)
            ? "refused"
            : null,
      getPendingSnapshot: () => pendingSnapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close: () => {
        closed = true;
        alwaysAllow = false;
        for (const [toolCallId, { toolName }] of pending)
          settle(toolCallId, {
            decision: "deny",
            reason: policyFor(toolName).stoppedReason,
          });
      },
      open: () => {
        closed = false;
      },
    };
  };

/**
 * Every tool the server issues with calls the user approves first: one whose
 * calls remove what the user built, and an update that prunes on some inputs.
 */
const approvalToolNames: readonly string[] = [
  ...browserExecutedToolNames,
].filter((toolName) => {
  const { destructive, prunes } = browserToolFacts(toolName);
  return destructive || prunes;
});

/** A call's input, parsed by its tool's own schema; throws on one it doesn't accept. */
const parseIssuedInput = (toolName: string, input: unknown): unknown => {
  const tool = browserExecutedTools.get(toolName);
  if (tool === undefined)
    throw new Error(`${toolName} is not issued to the browser.`);
  return tool.inputParser.parse(input);
};

/**
 * Whether the user approves a call first: every call of a tool that removes
 * what the user built, and a call of an update that would take arcs or fusion
 * memberships off `definition`, the open document. With none open there is
 * nothing to take.
 */
const requiresBrunchMutationApproval = (
  toolName: string,
  input: unknown,
  definition: SDCPN | undefined,
): boolean => {
  const { destructive, prunes } = browserToolFacts(toolName);
  return (
    destructive ||
    (prunes &&
      definition !== undefined &&
      canonicalCallsOf(toolName, input).some((call) =>
        updatePrunesReferences(definition, call.toolName, call.input),
      ))
  );
};

const spacedWords = (camelCase: string) =>
  camelCase.replace(/[A-Z]/gu, (letter) => ` ${letter.toLowerCase()}`);

/**
 * How the card names a parameter: by its name, the label the user reads, in
 * the net the call targets, the root net when it names no component. By its
 * ID when the parameter is gone or its name is empty.
 */
type ParameterLabel = (
  parameterId: string,
  targetComponentId: string | null | undefined,
) => string;

const parameterLabelOf =
  (definition: SDCPN): ParameterLabel =>
  (parameterId, targetComponentId) => {
    const net =
      targetComponentId == null
        ? definition
        : definition.components?.find(({ id }) => id === targetComponentId);
    return (
      net?.parameters.find(({ id }) => id === parameterId)?.name || parameterId
    );
  };

/** An arc's place end, by ID: the place's, or the instance's and its port's. */
const endpointName = (endpoint: ArcEndpoint): string =>
  endpoint.kind === "place"
    ? endpoint.placeId
    : `${endpoint.componentInstanceId} / ${endpoint.portPlaceId}`;

/** An arc id names its ends by endpoint key, a transition by its id. */
const arcEndName = (end: string): string => {
  const endpoint = parseArcEndpointKey(end);
  return endpoint ? endpointName(endpoint) : end;
};

/** An item of a batch removal: an arc by its two ends, a parameter by its name, any other by its ID. */
const describeItem = (
  type: string,
  id: string,
  parameterLabel: (parameterId: string) => string,
): string => {
  const arc = type === "arc" ? parseArcId(id) : null;
  if (arc) {
    return `${arcEndName(arc.sourceId)} → ${arcEndName(arc.targetId)}`;
  }
  return type === "parameter" ? parameterLabel(id) : id;
};

/** Whether a canonical call's operation removes what the user built. */
const isDestructiveOperation = (
  toolName: string,
): toolName is DestructivePetrinautOperation =>
  Object.hasOwn(petrinautToolEffects, toolName) &&
  petrinautToolEffects[toolName as keyof typeof petrinautToolEffects]
    .destructive;

/**
 * What one canonical removal removes, in the card's words, and what an update
 * the card shows takes with it; nothing for any other call. An entity is
 * named by its ID, the one name it has, and a parameter by its name.
 */
const canonicalRemovalDescriptions = (
  toolName: string,
  input: unknown,
  parameterLabel: ParameterLabel,
): readonly string[] => {
  if (toolName === "updatePlace")
    return [
      `Remove arcs and fusion memberships on port — ${mutationActionInputSchemas.updatePlace.parse(input).placeId}`,
    ];
  if (toolName === "updateComponentInstance")
    return [
      `Remove arcs and fusion memberships on component instance — ${mutationActionInputSchemas.updateComponentInstance.parse(input).instanceId}`,
    ];
  if (!isDestructiveOperation(toolName)) return [];
  switch (toolName) {
    case "removePlace":
      return [
        `Remove place — ${mutationActionInputSchemas.removePlace.parse(input).placeId}`,
      ];
    case "removeTransition":
      return [
        `Remove transition — ${mutationActionInputSchemas.removeTransition.parse(input).transitionId}`,
      ];
    case "removeArc": {
      const { arcDirection, endpoint, placeId, transitionId } =
        mutationActionInputSchemas.removeArc.parse(input);
      const target = placeId ?? (endpoint && endpointName(endpoint));
      return [`Remove ${arcDirection} arc — ${transitionId} ↔ ${target}`];
    }
    case "removeType":
      return [
        `Remove type — ${mutationActionInputSchemas.removeType.parse(input).typeId}`,
      ];
    case "removeTypeElement": {
      const { elementId, typeId } =
        mutationActionInputSchemas.removeTypeElement.parse(input);
      return [`Remove type element — ${typeId} / ${elementId}`];
    }
    case "removeDifferentialEquation":
      return [
        `Remove differential equation — ${mutationActionInputSchemas.removeDifferentialEquation.parse(input).equationId}`,
      ];
    case "removeParameter": {
      const { parameterId, targetComponentId } =
        mutationActionInputSchemas.removeParameter.parse(input);
      return [
        `Remove parameter — ${parameterLabel(parameterId, targetComponentId)}`,
      ];
    }
    case "removeScenario":
      return [
        `Remove scenario — ${mutationActionInputSchemas.removeScenario.parse(input).scenarioId}`,
      ];
    case "removeMetric":
      return [
        `Remove metric — ${mutationActionInputSchemas.removeMetric.parse(input).metricId}`,
      ];
    case "removeConstraint":
      return [
        `Remove constraint — ${nameOf(mutationActionInputSchemas.removeConstraint.parse(input).constraintId)}`,
      ];
    case "removeComponent":
      return [
        `Remove component — ${mutationActionInputSchemas.removeComponent.parse(input).componentId}`,
      ];
    case "removeComponentInstance":
      return [
        `Remove component instance — ${mutationActionInputSchemas.removeComponentInstance.parse(input).instanceId}`,
      ];
    case "removeFusion":
      return [
        `Remove fusion — ${mutationActionInputSchemas.removeFusion.parse(input).fusionId}`,
      ];
    case "removeFusionMember": {
      const { fusionId, member } =
        mutationActionInputSchemas.removeFusionMember.parse(input);
      return [`Remove fusion member — ${fusionId} / ${endpointName(member)}`];
    }
    case "replaceFusionMember": {
      const { fusionId, member, replacement } =
        mutationActionInputSchemas.replaceFusionMember.parse(input);
      return [
        `Replace fusion member — ${fusionId} / ${endpointName(member)} with ${endpointName(replacement)}`,
      ];
    }
    case "deleteItemsByIds": {
      const { items, targetComponentId } =
        mutationActionInputSchemas.deleteItemsByIds.parse(input);
      return items.map(
        ({ id, type }) =>
          `Remove ${spacedWords(type)} — ${describeItem(type, id, (parameterId) => parameterLabel(parameterId, targetComponentId))}`,
      );
    }
    default: {
      // Every destructive operation has the card's wording.
      const unworded: never = toolName;
      throw new Error(`No card wording for ${String(unworded)}.`);
    }
  }
};

/** What a call the card shows removes, through the canonical calls it makes. */
const removalDescriptions = (
  toolName: string,
  input: unknown,
  parameterLabel: ParameterLabel,
): readonly string[] =>
  canonicalCallsOf(toolName, input).flatMap((call) =>
    canonicalRemovalDescriptions(call.toolName, call.input, parameterLabel),
  );

/** The document a save names. */
const saveInputParser = { parse: parseHashSaveInput };

const passthrough = { parse: (value: unknown) => value };

const saveNotStarted = (reason: string): HashSaveOutcome => ({
  status: "not-started",
  reason,
});

/**
 * Later calls stay queued behind a waiting approval; a denial settles as not
 * applied. A save asks every time, after the host's own refusals, which
 * settle the same way without a card. `readDefinition` reads the open
 * document as the call's turn finds it, which says what an update would take
 * with it.
 */
export const createBrunchMutationAdmission =
  (
    approval: BrunchMutationApprovalCoordinator,
    readDefinition: () => SDCPN | undefined,
    hostSave?: BrunchHostSave,
  ): InBandBrowserCallAdmission =>
  async ({ toolCallId, toolName, input, signal }) => {
    if (toolName === saveToolName) {
      if (hostSave === undefined)
        throw new Error("This editor has no save for the agent to run.");
      const { refusal } = hostSave.read(
        saveInputParser.parse(input).documentId,
      );
      if (refusal !== null)
        return { admitted: false, output: saveNotStarted(refusal) };
      const decision = await approval.request({ toolCallId, toolName, signal });
      return decision.decision === "allow"
        ? { admitted: true }
        : { admitted: false, output: saveNotStarted(decision.reason) };
    }
    if (!requiresBrunchMutationApproval(toolName, input, readDefinition()))
      return { admitted: true };
    // An approval row renders only for inputs its schema accepts.
    parseIssuedInput(toolName, input);
    const decision = await approval.request({ toolCallId, toolName, signal });
    return decision.decision === "allow"
      ? { admitted: true }
      : {
          admitted: false,
          output: { applied: false, reason: decision.reason },
        };
  };

const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "3",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "neutral.a20",
  borderRadius: "lg",
  backgroundColor: "neutral.s00",
});
const actionsStyle = css({ display: "flex", gap: "2", flexWrap: "wrap" });

type WidgetProps = PetrinautAiInteractiveToolWidgetProps<unknown, unknown>;

const ApprovalActions = ({
  coordinator,
  toolCallId,
  toolName,
}: {
  readonly coordinator: BrunchMutationApprovalCoordinator;
  readonly toolCallId: string;
  readonly toolName: string;
}) => (
  <div className={actionsStyle}>
    <Button
      size="xs"
      tone="brand"
      type="button"
      onClick={() => coordinator.resolve(toolCallId, "allow")}
    >
      Allow
    </Button>
    {canAlwaysAllow(toolName) && (
      <Button
        size="xs"
        variant="subtle"
        type="button"
        onClick={() => coordinator.resolve(toolCallId, "always-allow")}
      >
        Always allow
      </Button>
    )}
    <Button
      size="xs"
      variant="ghost"
      type="button"
      className={css({ marginLeft: "auto" })}
      onClick={() => coordinator.resolve(toolCallId, "deny")}
    >
      Deny
    </Button>
  </div>
);

export const createBrunchMutationApprovalWidget = (
  coordinator: BrunchMutationApprovalCoordinator,
  toolName: string,
) => {
  const Widget = ({
    input,
    toolCallId,
    net,
  }: WidgetProps & {
    /** The open net, which holds the name of a parameter being removed. */
    readonly net: BrunchEditorApi["document"]["net"];
  }) => {
    const parameterLabel = parameterLabelOf(useStore(net));
    return (
      <section
        className={containerStyle}
        aria-label="Approve destructive edits"
      >
        <strong>Allow these destructive edits?</strong>
        <ul
          className={css({
            paddingLeft: "4",
            listStyleType: "disc",
            fontSize: "sm",
          })}
        >
          {removalDescriptions(toolName, input, parameterLabel).map(
            (description) => (
              <li key={description}>{description}</li>
            ),
          )}
        </ul>
        <p className={css({ fontSize: "xs", color: "neutral.s90" })}>
          Associated arcs or references may also be removed. Always allow
          applies to destructive edits in this conversation only, until you
          leave or reload.
        </p>
        <ApprovalActions
          coordinator={coordinator}
          toolCallId={toolCallId}
          toolName={toolName}
        />
      </section>
    );
  };
  return Widget;
};

/**
 * The card for an agent's save: Allow or Deny, never Always allow, since the
 * person decides each time when their work becomes the version others see.
 * A net that was never saved doesn't exist for anyone else yet, so its card
 * says the save makes its first version.
 */
export const createBrunchSaveApprovalWidget = (
  coordinator: BrunchMutationApprovalCoordinator,
  readSaveState: ReadBrunchDocumentSaveState,
) => {
  const Widget = ({ input, toolCallId }: WidgetProps) => {
    const { title, lastSavedTime } = readSaveState(
      saveInputParser.parse(input).documentId,
    );
    const creates = lastSavedTime === null;
    return (
      <section className={containerStyle} aria-label="Approve saving the net">
        <strong>
          {creates ? `Save ‘${title}’?` : `Save ‘${title}’ as a new version?`}
        </strong>
        <p className={css({ fontSize: "sm" })}>
          {creates ? (
            <>
              This net hasn&apos;t been saved yet. Saving it keeps everything in
              the editor, yours and the assistant&apos;s, as its first version.
            </>
          ) : (
            <>
              It saves every unsaved edit in the editor, yours and the
              assistant&apos;s. Others who can see this net will see it as the
              latest version.
            </>
          )}
        </p>
        {lastSavedTime !== null && (
          <p className={css({ fontSize: "xs", color: "neutral.s90" })}>
            Last saved {new Date(lastSavedTime).toLocaleString()}
          </p>
        )}
        <ApprovalActions
          coordinator={coordinator}
          toolCallId={toolCallId}
          toolName={saveToolName}
        />
      </section>
    );
  };
  return Widget;
};

/**
 * Approval widgets for the calls in `pending`, a coordinator snapshot. Build
 * them from each new snapshot: a widget shows only while its call waits.
 */
type ApprovalComponent = ComponentType<
  PetrinautAiInteractiveToolWidgetProps<unknown, unknown>
>;

export type BrunchMutationApprovalComponents = Readonly<
  Record<string, ApprovalComponent> &
    Partial<Record<typeof saveToolName, ApprovalComponent>>
>;

/**
 * One approval widget per tool with calls to approve, and the save card when
 * the host can save. Create once per coordinator and reuse across snapshots,
 * so a waiting approval re-renders instead of remounting.
 */
export const createBrunchMutationApprovalComponents = (
  coordinator: BrunchMutationApprovalCoordinator,
  hostSave?: BrunchHostSave,
): BrunchMutationApprovalComponents => ({
  ...(Object.fromEntries(
    approvalToolNames.map((toolName) => {
      const Widget = createBrunchMutationApprovalWidget(coordinator, toolName);
      const component: ApprovalComponent = (props) => (
        <WithBrunchEditorApi>
          {(api) => <Widget {...props} net={api.document.net} />}
        </WithBrunchEditorApi>
      );
      return [toolName, component];
    }),
  ) as Record<string, ApprovalComponent>),
  ...(hostSave === undefined
    ? {}
    : {
        [saveToolName]: createBrunchSaveApprovalWidget(
          coordinator,
          hostSave.read,
        ),
      }),
});

/**
 * Approval tools for the calls in `pending`, a coordinator snapshot. Build
 * them from each new snapshot: a widget shows only while its call waits.
 */
export const createBrunchMutationApprovalInteractiveTools = (
  components: BrunchMutationApprovalComponents,
  pending: ReadonlySet<string>,
): readonly PetrinautAiInteractiveTool[] => {
  const saveComponent = components[saveToolName];
  return [
    ...approvalToolNames.flatMap((toolName) => {
      const component = components[toolName];
      return component === undefined
        ? []
        : [
            definePetrinautAiInteractiveTool<unknown, unknown>({
              toolName,
              inputParser: {
                parse: (value) => parseIssuedInput(toolName, value),
              },
              outputParser: passthrough,
              // Earlier rows of the same tool keep their normal presentation.
              shouldHandle: ({ toolCallId }) => pending.has(toolCallId),
              component,
            }),
          ];
    }),
    ...(saveComponent === undefined
      ? []
      : [
          definePetrinautAiInteractiveTool<unknown, unknown>({
            toolName: saveToolName,
            inputParser: saveInputParser,
            outputParser: passthrough,
            shouldHandle: ({ toolCallId }) => pending.has(toolCallId),
            component: saveComponent,
          }),
        ]),
  ];
};

/**
 * The approval tools for `coordinator`, rebuilt from each pending snapshot. A
 * call that starts waiting while nothing else re-renders the transcript, such
 * as the second removal of a step after the first was allowed, still shows.
 */
export const useBrunchMutationApprovalTools = (
  coordinator: BrunchMutationApprovalCoordinator,
  hostSave?: BrunchHostSave,
): readonly PetrinautAiInteractiveTool[] => {
  const pending = useSyncExternalStore(
    coordinator.subscribe,
    coordinator.getPendingSnapshot,
    coordinator.getPendingSnapshot,
  );
  const components = useMemo(
    () => createBrunchMutationApprovalComponents(coordinator, hostSave),
    [coordinator, hostSave],
  );
  return useMemo(
    () => createBrunchMutationApprovalInteractiveTools(components, pending),
    [components, pending],
  );
};
