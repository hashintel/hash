import { useMemo, useState, type ComponentType } from "react";

import { brunchTools } from "@hashintel/brunch-agent";
import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  aiCommandActionInputSchemas,
  fusionLabel,
  mutationActionInputSchemas,
  parseArcEndpointKey,
  parseArcId,
  updatePrunesReferences,
  type ArcEndpoint,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { useStore } from "@hashintel/petrinaut/ui/plugin";

import {
  parseHashSaveInput,
  type HashSaveOutcome,
} from "../../../contracts/hosts/hash/save";
import {
  browserExecutedToolNames,
  browserExecutedTools,
  browserToolFacts,
  canonicalCallsOf,
} from "../../../contracts/hosts/petrinaut/browser-executed-tools";
import {
  type DestructivePetrinautOperation,
  petrinautToolEffects,
} from "../../../contracts/hosts/petrinaut/petrinaut-tool-effects";
import { typeElementName } from "../../hosts/petrinaut/tool-summaries";
import {
  approvedByKind,
  hasPendingApproval,
  isApprovalOptionKind,
} from "../../thread/approval";
import {
  definePetrinautAiInteractiveTool,
  type PetrinautAiInteractiveTool,
  type PetrinautAiInteractiveToolWidgetProps,
} from "../../tools/ai-interactive-tool";
import { layoutToolName, offers, policyFor } from "../../tools/approval-policy";
import { WithBrunchEditorApi } from "../editor-api";

import type {
  BrunchHostSave,
  ReadBrunchDocumentSaveState,
} from "../../hosts/hash/hash-petrinaut-save";
import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type { ApprovalOptionKind } from "../../thread/view";
import type { ToolApprovalState } from "../../tools/approval-policy";
import type {
  ConfirmLease,
  InBandBrowserCallAdmission,
} from "../../tools/in-band-browser-call";

type BrunchMutationApprovalDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "deny"; readonly reason: string };

/** How a waiting call was answered; `always` asks for standing permission. */
type ApprovalAnswer =
  | { readonly decision: "allow"; readonly always: boolean }
  | Extract<BrunchMutationApprovalDecision, { readonly decision: "deny" }>;

type PendingApproval = {
  readonly toolName: string;
  readonly resolve: (answer: ApprovalAnswer) => void;
  readonly removeAbortListener: () => void;
};

export interface BrunchMutationApprovalCoordinator {
  /**
   * Waits for the person's answer. One that allows the call takes effect,
   * Always allow included, only once `confirmLease` resolves; when it
   * rejects, so does the request. A call that standing permission already
   * covers is allowed at once.
   */
  request(params: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly signal: AbortSignal;
    readonly confirmLease: ConfirmLease;
  }): Promise<BrunchMutationApprovalDecision>;
  /**
   * Answers a waiting call. Returns `false`, changing nothing, for a call that
   * isn't waiting or an answer its tool doesn't offer.
   */
  resolve(toolCallId: string, kind: ApprovalOptionKind): boolean;
  hasPending(toolCallId: string): boolean;
  /**
   * A refused call keeps its streamed input-available state until the refusal
   * output round-trips, so its part alone cannot tell it from an executing call.
   */
  approvalState(toolCallId: string): ToolApprovalState | null;
  /**
   * Whether the person answered the call with Deny. A call stopped or closed
   * before anyone answered is refused in `approvalState` but not here.
   */
  refusedByPerson(toolCallId: string): boolean;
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

/** One ephemeral approval authority. Create once per mounted conversation. */
export const createBrunchMutationApprovalCoordinator =
  (): BrunchMutationApprovalCoordinator => {
    const pending = new Map<string, PendingApproval>();
    const refused = new Set<string>();
    const deniedByPerson = new Set<string>();
    const listeners = new Set<() => void>();
    let alwaysAllow = false;
    let closed = false;
    let closings = 0;
    let pendingSnapshot: ReadonlySet<string> = new Set();
    const notify = () => {
      pendingSnapshot = new Set(pending.keys());
      listeners.forEach((listener) => listener());
    };
    const settle = (toolCallId: string, answer: ApprovalAnswer) => {
      const approval = pending.get(toolCallId);
      if (!approval) return false;
      pending.delete(toolCallId);
      if (answer.decision === "deny") refused.add(toolCallId);
      approval.removeAbortListener();
      approval.resolve(answer);
      notify();
      return true;
    };

    return {
      request: async ({ toolCallId, toolName, signal, confirmLease }) => {
        const stopped = {
          decision: "deny",
          reason: policyFor(toolName).stoppedReason,
        } as const;
        if (closed || signal.aborted) {
          refused.add(toolCallId);
          return stopped;
        }
        if (alwaysAllow && offers(toolName, "allow-always"))
          return { decision: "allow" };
        const closingsBefore = closings;
        // Read again after each await: a Stop can land as the lease is confirmed.
        const aborted = () => signal.aborted;
        const answer = await new Promise<ApprovalAnswer>((resolve) => {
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
        if (answer.decision === "deny") return answer;
        await confirmLease();
        if (aborted() || closings !== closingsBefore) {
          refused.add(toolCallId);
          return stopped;
        }
        if (answer.always) alwaysAllow = true;
        return { decision: "allow" };
      },
      resolve: (toolCallId, kind) => {
        const approval = pending.get(toolCallId);
        if (!approval || closed || !offers(approval.toolName, kind))
          return false;
        if (kind === "reject-once") deniedByPerson.add(toolCallId);
        return settle(
          toolCallId,
          kind === "reject-once"
            ? {
                decision: "deny",
                reason: policyFor(approval.toolName).deniedReason,
              }
            : { decision: "allow", always: kind === "allow-always" },
        );
      },
      hasPending: (toolCallId) => pending.has(toolCallId),
      approvalState: (toolCallId) =>
        pending.has(toolCallId)
          ? "awaiting"
          : refused.has(toolCallId)
            ? "refused"
            : null,
      refusedByPerson: (toolCallId) => deniedByPerson.has(toolCallId),
      getPendingSnapshot: () => pendingSnapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close: () => {
        closed = true;
        closings += 1;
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

/** Whether the agent asked the person before this auto layout. */
const asksBeforeLayout = (input: unknown): boolean =>
  aiCommandActionInputSchemas.applyAutoLayout.parse(input).askUserFirst;

/**
 * Whether the user approves a call first: every call of a tool that removes
 * what the user built; an auto layout the agent asks about first, or one on
 * a net the agent didn't build from empty in this page session or that
 * anything else has changed since, moves and descriptions included;
 * and a call of an update that would take arcs or fusion memberships off
 * `definition`, the open document. With none open there is nothing to take.
 */
const requiresBrunchMutationApproval = (
  toolName: string,
  input: unknown,
  definition: SDCPN | undefined,
  netIsAsModelBuiltIt: () => boolean,
): boolean => {
  const { destructive, prunes } = browserToolFacts(toolName);
  return (
    destructive ||
    (toolName === layoutToolName &&
      (asksBeforeLayout(input) || !netIsAsModelBuiltIt())) ||
    (prunes &&
      definition !== undefined &&
      canonicalCallsOf(toolName, input).some((call) =>
        updatePrunesReferences(definition, call.toolName, call.input),
      ))
  );
};

const spacedWords = (camelCase: string) =>
  camelCase.replace(/[A-Z]/gu, (letter) => ` ${letter.toLowerCase()}`);

type NamedItem = { readonly id: string; readonly name: string };

type NetItems = Pick<
  SDCPN,
  | "places"
  | "transitions"
  | "types"
  | "differentialEquations"
  | "parameters"
  | "visualizers"
  | "componentInstances"
  | "fusions"
>;

const namedNetItemsOf = (
  definition: Pick<SDCPN, "components">,
  net: NetItems,
): NamedItem[] => [
  ...net.places,
  ...net.transitions,
  ...net.types,
  ...net.differentialEquations,
  ...net.parameters,
  ...(net.visualizers ?? []),
  ...(net.componentInstances ?? []),
  // A fusion has no name of its own: it goes by the place that leads it.
  ...(net.fusions ?? []).map((fusion) => ({
    id: fusion.id,
    name: fusionLabel(definition, net, fusion) ?? fusion.id,
  })),
];

/**
 * The document's named items, components included. Ids are UUIDs, so names
 * describe removals. A type element's ID is its own only within its type, so
 * type elements are named through their type instead.
 */
const namedItemsOf = (definition: SDCPN): NamedItem[] => [
  ...namedNetItemsOf(definition, definition),
  ...(definition.scenarios ?? []),
  ...(definition.metrics ?? []),
  ...(definition.constraints ?? []),
  ...(definition.components ?? []).flatMap((component) => [
    component,
    ...namedNetItemsOf(definition, component),
  ]),
];

/** Looks up an item's name, falling back to its id when the item is unnamed or gone. */
const nameLookupOf = (definition: SDCPN): ((id: string) => string) => {
  const namesById = new Map(
    namedItemsOf(definition).map(({ id, name }) => [id, name]),
  );
  return (id) => namesById.get(id) || id;
};

const endpointName = (
  endpoint: ArcEndpoint,
  nameOf: (id: string) => string,
): string =>
  endpoint.kind === "place"
    ? nameOf(endpoint.placeId)
    : `${nameOf(endpoint.componentInstanceId)} / ${nameOf(endpoint.portPlaceId)}`;

/** An arc id names its ends by endpoint key, a transition by its id. */
const arcEndName = (end: string, nameOf: (id: string) => string): string => {
  const endpoint = parseArcEndpointKey(end);
  return endpoint ? endpointName(endpoint, nameOf) : nameOf(end);
};

const describeItem = (
  type: string,
  id: string,
  nameOf: (id: string) => string,
): string => {
  const arc = type === "arc" ? parseArcId(id) : null;
  return arc
    ? `${arcEndName(arc.sourceId, nameOf)} → ${arcEndName(arc.targetId, nameOf)}`
    : nameOf(id);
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
 * the card shows takes with it; nothing for any other call.
 */
const canonicalRemovalDescriptions = (
  toolName: string,
  input: unknown,
  definition: SDCPN,
  nameOf: (id: string) => string,
): readonly string[] => {
  if (toolName === "updatePlace")
    return [
      `Remove arcs and fusion memberships on port — ${nameOf(mutationActionInputSchemas.updatePlace.parse(input).placeId)}`,
    ];
  if (toolName === "updateComponentInstance")
    return [
      `Remove arcs and fusion memberships on component instance — ${nameOf(mutationActionInputSchemas.updateComponentInstance.parse(input).instanceId)}`,
    ];
  if (!isDestructiveOperation(toolName)) return [];
  switch (toolName) {
    case "removePlace":
      return [
        `Remove place — ${nameOf(mutationActionInputSchemas.removePlace.parse(input).placeId)}`,
      ];
    case "removeTransition":
      return [
        `Remove transition — ${nameOf(mutationActionInputSchemas.removeTransition.parse(input).transitionId)}`,
      ];
    case "removeArc": {
      const { arcDirection, endpoint, placeId, transitionId } =
        mutationActionInputSchemas.removeArc.parse(input);
      const target =
        placeId !== undefined
          ? nameOf(placeId)
          : endpoint && endpointName(endpoint, nameOf);
      return [
        `Remove ${arcDirection} arc — ${nameOf(transitionId)} ↔ ${target}`,
      ];
    }
    case "removeType":
      return [
        `Remove type — ${nameOf(mutationActionInputSchemas.removeType.parse(input).typeId)}`,
      ];
    case "removeTypeElement": {
      const { elementId, targetComponentId, typeId } =
        mutationActionInputSchemas.removeTypeElement.parse(input);
      const net = targetComponentId
        ? definition.components?.find(({ id }) => id === targetComponentId)
        : definition;
      return [
        `Remove type element — ${nameOf(typeId)} / ${typeElementName(net, typeId, elementId) ?? elementId}`,
      ];
    }
    case "removeDifferentialEquation":
      return [
        `Remove differential equation — ${nameOf(mutationActionInputSchemas.removeDifferentialEquation.parse(input).equationId)}`,
      ];
    case "removeParameter":
      return [
        `Remove parameter — ${nameOf(mutationActionInputSchemas.removeParameter.parse(input).parameterId)}`,
      ];
    case "removeScenario":
      return [
        `Remove scenario — ${nameOf(mutationActionInputSchemas.removeScenario.parse(input).scenarioId)}`,
      ];
    case "removeMetric":
      return [
        `Remove metric — ${nameOf(mutationActionInputSchemas.removeMetric.parse(input).metricId)}`,
      ];
    case "removeConstraint":
      return [
        `Remove constraint — ${nameOf(mutationActionInputSchemas.removeConstraint.parse(input).constraintId)}`,
      ];
    case "removeComponent":
      return [
        `Remove component — ${nameOf(mutationActionInputSchemas.removeComponent.parse(input).componentId)}`,
      ];
    case "removeComponentInstance":
      return [
        `Remove component instance — ${nameOf(mutationActionInputSchemas.removeComponentInstance.parse(input).instanceId)}`,
      ];
    case "removeFusion":
      return [
        `Remove fusion — ${nameOf(mutationActionInputSchemas.removeFusion.parse(input).fusionId)}`,
      ];
    case "removeFusionMember": {
      const { fusionId, member } =
        mutationActionInputSchemas.removeFusionMember.parse(input);
      return [
        `Remove fusion member — ${nameOf(fusionId)} / ${endpointName(member, nameOf)}`,
      ];
    }
    case "replaceFusionMember": {
      const { fusionId, member, replacement } =
        mutationActionInputSchemas.replaceFusionMember.parse(input);
      return [
        `Replace fusion member — ${nameOf(fusionId)} / ${endpointName(member, nameOf)} with ${endpointName(replacement, nameOf)}`,
      ];
    }
    case "removeNetVisualizer":
      return [
        `Remove visualizer — ${nameOf(mutationActionInputSchemas.removeNetVisualizer.parse(input).visualizerId)}`,
      ];
    case "deleteItemsByIds":
      return mutationActionInputSchemas.deleteItemsByIds
        .parse(input)
        .items.map(
          ({ id, type }) =>
            `Remove ${spacedWords(type)} — ${describeItem(type, id, nameOf)}`,
        );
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
  definition: SDCPN,
): readonly string[] => {
  const nameOf = nameLookupOf(definition);
  return canonicalCallsOf(toolName, input).flatMap((call) =>
    canonicalRemovalDescriptions(call.toolName, call.input, definition, nameOf),
  );
};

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
 * with it; `netIsAsModelBuiltIt` says whether the agent built the net from
 * empty in this page session with nothing else changing it, moves and
 * descriptions included. A refused auto layout, denied or stopped, calls
 * `forgetModelChange`, so every later one asks until the agent builds a net
 * from empty again.
 */
export const createBrunchMutationAdmission =
  ({
    approval,
    readDefinition,
    netIsAsModelBuiltIt,
    forgetModelChange,
    hostSave,
  }: {
    readonly approval: BrunchMutationApprovalCoordinator;
    readonly readDefinition: () => SDCPN | undefined;
    readonly netIsAsModelBuiltIt: () => boolean;
    readonly forgetModelChange: () => void;
    readonly hostSave?: BrunchHostSave;
  }): InBandBrowserCallAdmission =>
  async ({ toolCallId, toolName, input, signal, confirmLease }) => {
    if (toolName === saveToolName) {
      if (hostSave === undefined)
        throw new Error("This editor has no save for the agent to run.");
      const { refusal } = hostSave.read(
        saveInputParser.parse(input).documentId,
      );
      if (refusal !== null)
        return { admitted: false, output: saveNotStarted(refusal) };
      const decision = await approval.request({
        toolCallId,
        toolName,
        signal,
        confirmLease,
      });
      return decision.decision === "allow"
        ? { admitted: true }
        : { admitted: false, output: saveNotStarted(decision.reason) };
    }
    if (
      !requiresBrunchMutationApproval(
        toolName,
        input,
        readDefinition(),
        netIsAsModelBuiltIt,
      )
    )
      return { admitted: true };
    // An approval row renders only for inputs its schema accepts.
    parseIssuedInput(toolName, input);
    const decision = await approval.request({
      toolCallId,
      toolName,
      signal,
      confirmLease,
    });
    if (decision.decision === "allow") return { admitted: true };
    if (toolName === layoutToolName) forgetModelChange();
    return {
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

const optionLabels: Record<ApprovalOptionKind, string> = {
  "allow-once": "Allow",
  "allow-always": "Always allow",
  "reject-once": "Deny",
};

/**
 * The options the call's approval offers, answered through the runtime. Once
 * one is chosen none can be chosen again until the approval changes, or until
 * the runtime refuses the answer.
 */
const ApprovalActions = ({
  approval,
  respondToApproval,
}: Pick<WidgetProps, "approval" | "respondToApproval">) => {
  const [answered, setAnswered] = useState<WidgetProps["approval"]>();
  if (approval?.options === undefined) return null;
  const chosen = answered === approval;
  const answer = async (optionId: string) => {
    setAnswered(approval);
    try {
      await respondToApproval({ optionId });
    } catch (error) {
      setAnswered(undefined);
      // oxlint-disable-next-line no-console -- reports the refusal as assistant-ui reports a rejected tool result.
      console.error("[ApprovalActions] respondToApproval rejected", error);
    }
  };
  return (
    <div className={actionsStyle}>
      {approval.options.map((option, index) => (
        <Button
          key={option.id}
          size="xs"
          type="button"
          disabled={chosen}
          {...(isApprovalOptionKind(option.kind) && !approvedByKind[option.kind]
            ? { variant: "ghost", className: css({ marginLeft: "auto" }) }
            : index === 0
              ? { tone: "brand" }
              : { variant: "subtle" })}
          onClick={() => {
            void answer(option.id);
          }}
        >
          {isApprovalOptionKind(option.kind)
            ? optionLabels[option.kind]
            : (option.label ?? option.id)}
        </Button>
      ))}
    </div>
  );
};

export const createBrunchMutationApprovalWidget = (toolName: string) => {
  const Widget = ({
    args,
    approval,
    respondToApproval,
    net,
  }: WidgetProps & {
    /** The open net, which names the items being removed. */
    readonly net: BrunchEditorApi["document"]["net"];
  }) => {
    const definition = useStore(net);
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
          {removalDescriptions(toolName, args, definition).map(
            (description) => (
              <li key={description}>{description}</li>
            ),
          )}
        </ul>
        <p className={css({ textStyle: "xs", color: "neutral.s90" })}>
          Associated arcs or references may also be removed. Always allow
          applies to destructive edits in this conversation only, until you
          leave or reload.
        </p>
        <ApprovalActions
          approval={approval}
          respondToApproval={respondToApproval}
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
  readSaveState: ReadBrunchDocumentSaveState,
) => {
  const Widget = ({ args, approval, respondToApproval }: WidgetProps) => {
    const { title, lastSavedTime } = readSaveState(
      saveInputParser.parse(args).documentId,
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
          <p className={css({ textStyle: "xs", color: "neutral.s90" })}>
            Last saved {new Date(lastSavedTime).toLocaleString()}
          </p>
        )}
        <ApprovalActions
          approval={approval}
          respondToApproval={respondToApproval}
        />
      </section>
    );
  };
  return Widget;
};

/**
 * The card for an auto layout the agent asks about first: Allow or Deny,
 * never Always allow.
 */
export const createBrunchLayoutApprovalWidget = () => {
  const Widget = ({ approval, respondToApproval }: WidgetProps) => (
    <section className={containerStyle} aria-label="Approve auto layout">
      <strong>Run auto layout?</strong>
      <p className={css({ fontSize: "sm" })}>
        The assistant suggests running auto layout on the net. This may
        reposition places and transitions.
      </p>
      <ApprovalActions
        approval={approval}
        respondToApproval={respondToApproval}
      />
    </section>
  );
  return Widget;
};

type ApprovalComponent = ComponentType<
  PetrinautAiInteractiveToolWidgetProps<unknown, unknown>
>;

export type BrunchMutationApprovalComponents = Readonly<
  Record<string, ApprovalComponent> &
    Partial<Record<typeof saveToolName, ApprovalComponent>> &
    Record<typeof layoutToolName, ApprovalComponent>
>;

/**
 * One approval widget per tool with calls to approve, the auto layout card,
 * and the save card when the host can save. Create once and reuse across
 * snapshots, so a waiting approval re-renders instead of remounting.
 */
export const createBrunchMutationApprovalComponents = (
  hostSave?: BrunchHostSave,
): BrunchMutationApprovalComponents => ({
  ...(Object.fromEntries(
    approvalToolNames.map((toolName) => {
      const Widget = createBrunchMutationApprovalWidget(toolName);
      const component: ApprovalComponent = (props) => (
        <WithBrunchEditorApi>
          {(api) => <Widget {...props} net={api.document.net} />}
        </WithBrunchEditorApi>
      );
      return [toolName, component];
    }),
  ) as Record<string, ApprovalComponent>),
  [layoutToolName]: createBrunchLayoutApprovalWidget(),
  ...(hostSave === undefined
    ? {}
    : {
        [saveToolName]: createBrunchSaveApprovalWidget(hostSave.read),
      }),
});

/**
 * Approval tools whose cards draw a call while its part carries a pending
 * approval, which the chat sets while the coordinator holds the call.
 */
export const createBrunchMutationApprovalInteractiveTools = (
  components: BrunchMutationApprovalComponents,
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
              // A call draws its card only while its part's approval is
              // pending; earlier rows of the same tool, and a call with no
              // approval or an answered one, keep their normal presentation.
              shouldHandle: hasPendingApproval,
              component,
            }),
          ];
    }),
    definePetrinautAiInteractiveTool<unknown, unknown>({
      toolName: layoutToolName,
      // Brunch's card asks in place of the built-in auto layout prompt.
      replacesBuiltIn: true,
      inputParser: {
        parse: (value) => parseIssuedInput(layoutToolName, value),
      },
      outputParser: passthrough,
      shouldHandle: hasPendingApproval,
      component: components[layoutToolName],
    }),
    ...(saveComponent === undefined
      ? []
      : [
          definePetrinautAiInteractiveTool<unknown, unknown>({
            toolName: saveToolName,
            inputParser: saveInputParser,
            outputParser: passthrough,
            shouldHandle: hasPendingApproval,
            component: saveComponent,
          }),
        ]),
  ];
};

/** The approval tools, built once for `hostSave`. */
export const useBrunchMutationApprovalTools = (
  hostSave?: BrunchHostSave,
): readonly PetrinautAiInteractiveTool[] =>
  useMemo(
    () =>
      createBrunchMutationApprovalInteractiveTools(
        createBrunchMutationApprovalComponents(hostSave),
      ),
    [hostSave],
  );
