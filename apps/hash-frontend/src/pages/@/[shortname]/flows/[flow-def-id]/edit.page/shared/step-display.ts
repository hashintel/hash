import { typedKeys } from "@local/advanced-types/typed-entries";
import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";

import { getActionPaths } from "./step-paths";
import { textTransformOperations } from "./text-transform-operations";

import type { TriggerKind } from "./flow-triggers";
import type { IconName } from "@hashintel/ds-components";
import type {
  ActionDefinition,
  FlowActionDefinitionId,
  StepDefinition,
} from "@local/hash-isomorphic-utils/flows/types";

/** A definition may name an action that doesn't exist. */
export const getActionDefinition = (actionDefinitionId: string) =>
  (
    actionDefinitions as Partial<
      Record<string, ActionDefinition<FlowActionDefinitionId>>
    >
  )[actionDefinitionId];

/** A decision's paths only route the run. If's paths also carry the value it tested. */
export const getStepOutputNames = (step: StepDefinition<string>) => {
  if (step.kind === "for-each") {
    return step.collect ? [step.collect.as] : [];
  }

  const action = getActionDefinition(step.actionDefinitionId);
  const names = action?.outputs.map(({ name }) => name) ?? [];
  if (!action?.awaitsDecision) {
    return names;
  }

  const paths = getActionPaths(step.actionDefinitionId);
  return names.filter(
    (name) => !paths.some(({ outputName }) => name === outputName),
  );
};

export const stepNoun = { singular: "step", plural: "steps" } as const;

export const countSteps = (count: number) =>
  `${count} ${count === 1 ? stepNoun.singular : stepNoun.plural}`;

/** A step's hue: its group's, or neutral for what belongs to no group, such as Start. */
export type StepTone =
  | "yellow"
  | "blue"
  | "pink"
  | "orange"
  | "green"
  | "purple"
  | "neutral";

/** In the order the Add tab and the add menu list them, each in the hue its steps' tiles take by default. */
const actionGroups = {
  people: { label: "People", icon: "user", tone: "yellow" },
  messages: { label: "Messages", icon: "at", tone: "blue" },
  documents: { label: "Documents", icon: "download", tone: "orange" },
  /* Shares Documents' hue until Design picks one. */
  research: { label: "Research", icon: "microscope", tone: "orange" },
  /* Shares People's hue until Design picks one. */
  contacts: { label: "Contacts", icon: "user", tone: "yellow" },
  entities: { label: "Entities", icon: "asterisk", tone: "green" },
  /* The palette has no hue left for these, so they share Flow control's. */
  text: { label: "Text", icon: "text", tone: "purple" },
  lists: { label: "Lists", icon: "list", tone: "purple" },
  flowControl: { label: "Flow control", icon: "rotate", tone: "purple" },
} as const satisfies Record<
  string,
  { label: string; icon: IconName; tone: StepTone }
>;

type ActionGroupId = keyof typeof actionGroups;

type ActionListing = {
  /** What people call the action, which can differ from its definition's name. */
  label: string;
  description: string;
  /** What else a search finds the action by, such as the operations it offers. */
  searchTerms?: string[];
  groupId: ActionGroupId;
  icon: IconName;
  /** Set when the tile's hue isn't its group's: AI steps are pink in any group. */
  tone?: StepTone;
  /** The service the action uses, shown beside its name and matched by a search. */
  provider?: string;
};

export type AddableAction = ActionListing & {
  actionDefinitionId: FlowActionDefinitionId;
};

/** A For each, which runs the steps inside it rather than an action. */
type ForEachListing = ActionListing & { forEach: true };

/** In the designs but without a definition yet, so it is listed but can't be added. */
type UpcomingAction = ActionListing & { upcomingId: string };

export type ListedAction = AddableAction | ForEachListing | UpcomingAction;

/** Shown on an upcoming action's row while it is hovered. */
export const upcomingNote = "Soon";

export const isAddableAction = (
  action: ListedAction,
): action is AddableAction => "actionDefinitionId" in action;

export const isUpcomingAction = (
  action: ListedAction,
): action is UpcomingAction => "upcomingId" in action;

/** What picking For each to add gives, in place of an action definition id. */
export const forEachAddId = "forEach";

/** What picking a listed action to add gives: its action definition id, or `forEachAddId`. */
export const getAddId = (action: AddableAction | ForEachListing) =>
  "forEach" in action ? forEachAddId : action.actionDefinitionId;

/** Also how a for-each step in a flow is shown. */
const forEachListing = {
  forEach: true,
  label: "For each",
  description:
    "Run the steps inside once per item of a list, in parallel, and collect one output from every item.",
  groupId: "flowControl",
  icon: "rotate",
} as const satisfies ForEachListing;

/**
 * In the order each group lists them. Wait (FE-2012) and the definitions kept from before the editor aren't listed.
 */
const listedActions: ListedAction[] = [
  {
    actionDefinitionId: "askAPerson",
    label: "Ask a person",
    description: "Ask someone to approve or reject",
    groupId: "people",
    icon: "user",
  },
  {
    actionDefinitionId: "sendEmail",
    label: "Send email",
    description: "Send a plain-text email to one address",
    groupId: "messages",
    icon: "at",
  },
  {
    actionDefinitionId: "draftMessage",
    label: "Draft email",
    description: "Write an email's subject and body",
    groupId: "messages",
    icon: "feather",
    tone: "pink",
  },
  {
    actionDefinitionId: "getFileFromUrl",
    label: "Fetch file",
    description: "Download a file from a URL into HASH",
    groupId: "documents",
    icon: "download",
  },
  {
    actionDefinitionId: "enrichCompany",
    label: "Enrich company",
    description: "Look a company up by its domain or LinkedIn URL",
    groupId: "research",
    icon: "microscope",
    provider: "Clay",
  },
  {
    actionDefinitionId: "enrichPerson",
    label: "Enrich person",
    description: "Look a person up by their email or LinkedIn URL",
    groupId: "research",
    icon: "user",
    provider: "Clay",
  },
  {
    actionDefinitionId: "findPeople",
    label: "Find people",
    description: "Search people by their attributes and segments",
    groupId: "contacts",
    icon: "search",
    provider: "Customer.io",
  },
  {
    actionDefinitionId: "getPerson",
    label: "Get person",
    description: "Read a person's email and chosen attributes",
    groupId: "contacts",
    icon: "user",
    provider: "Customer.io",
  },
  {
    actionDefinitionId: "updatePerson",
    label: "Update person",
    description: "Save attributes and a time stamp to a person",
    groupId: "contacts",
    icon: "pencil",
    provider: "Customer.io",
  },
  {
    actionDefinitionId: "queryEntities",
    label: "Find entities",
    description: "Search one or more entity types, with conditions",
    groupId: "entities",
    icon: "search",
  },
  {
    actionDefinitionId: "readEntity",
    label: "Read entity",
    description: "Get the value of one property of an entity",
    groupId: "entities",
    icon: "fileLines",
  },
  {
    actionDefinitionId: "createEntity",
    label: "Create entity",
    description: "Add a new entity to the graph",
    groupId: "entities",
    icon: "squarePlus",
  },
  {
    actionDefinitionId: "updateEntity",
    label: "Update entity",
    description: "Change properties on an existing entity",
    groupId: "entities",
    icon: "pencil",
  },
  {
    actionDefinitionId: "transformText",
    label: "Transform text",
    description:
      "Split, trim or change the case of text, or get an email's domain",
    /* Format is what other flow builders call a step like this. */
    searchTerms: [...textTransformOperations.map(({ text }) => text), "Format"],
    groupId: "text",
    icon: "text",
  },
  {
    actionDefinitionId: "filterList",
    label: "Filter list",
    description: "Split a list into matching and other items",
    groupId: "lists",
    icon: "filter",
  },
  {
    actionDefinitionId: "find",
    label: "Find",
    description: "Pick the first item of a list that matches a condition",
    groupId: "lists",
    icon: "bullseye",
  },
  {
    actionDefinitionId: "orderBy",
    label: "Order by",
    description: "Sort a list by its items, one of their fields or a property",
    groupId: "lists",
    icon: "sortDown",
  },
  {
    actionDefinitionId: "takeFirst",
    label: "Take first",
    description: "Keep the first items of a list, up to a count",
    groupId: "lists",
    icon: "circleOne",
  },
  {
    actionDefinitionId: "aggregate",
    label: "Aggregate",
    description:
      "Count a list's items, or take their sum, average, minimum or maximum",
    groupId: "lists",
    icon: "function",
  },
  {
    actionDefinitionId: "if",
    label: "If",
    description: "Send a value to Yes or No by a condition",
    groupId: "flowControl",
    icon: "diagramSubtask",
  },
  {
    actionDefinitionId: "classify",
    label: "Classify",
    description: "Sort text or entities into categories you choose",
    groupId: "flowControl",
    icon: "sparkles",
    tone: "pink",
  },
  forEachListing,
];

const addableActions = listedActions.filter(isAddableAction);

/** The hue of an action's tile: its own if it names one, otherwise its group's. */
export const getActionTone = ({
  groupId,
  tone,
}: Pick<ActionListing, "groupId" | "tone">) =>
  tone ?? actionGroups[groupId].tone;

/** `undefined` for an action that can't be added. */
export const findAddableAction = (actionDefinitionId: string) =>
  addableActions.find(
    (action) => action.actionDefinitionId === actionDefinitionId,
  );

/** Offered on an empty flow: actions that can start one, needing only the flow's inputs. */
export const recommendedActions = (
  [
    "queryEntities",
    "getFileFromUrl",
    "createEntity",
  ] satisfies FlowActionDefinitionId[]
).flatMap((actionDefinitionId) => findAddableAction(actionDefinitionId) ?? []);

export type ActionGroup = {
  groupId: ActionGroupId;
  label: string;
  icon: IconName;
  actions: ListedAction[];
};

/**
 * The groups of actions in the Add tab and the add menu, upcoming actions included. Inside a for-each step, For each
 * isn't listed, as a flow can't have one inside another.
 */
export const getListedActionGroups = ({
  insideForEach = false,
} = {}): ActionGroup[] =>
  typedKeys(actionGroups).map((groupId) => ({
    groupId,
    label: actionGroups[groupId].label,
    icon: actionGroups[groupId].icon,
    actions: listedActions.filter(
      (action) =>
        action.groupId === groupId &&
        !(insideForEach && action === forEachListing),
    ),
  }));

/**
 * The listed actions whose name, provider or search terms contain `query`, ignoring case, in group order.
 */
export const searchListedActions = (
  query: string,
  options: { insideForEach?: boolean } = {},
): ListedAction[] => {
  const needle = query.trim().toLowerCase();

  return getListedActionGroups(options)
    .flatMap(({ actions }) => actions)
    .filter(({ label, provider, searchTerms = [] }) =>
      [label, provider, ...searchTerms].some((term) =>
        term?.toLowerCase().includes(needle),
      ),
    );
};

export const startDisplay = {
  title: "Start",
  description: "Flow inputs",
  icon: "play",
  tone: "neutral",
} as const satisfies {
  title: string;
  description: string;
  icon: IconName;
  tone: StepTone;
};

export const triggerDisplays = {
  manual: { title: "Manual", icon: "user" },
  schedule: { title: "Schedule", icon: "calendar" },
} as const satisfies Record<TriggerKind, { title: string; icon: IconName }>;

/** `group` is `undefined` for an action that isn't listed, which belongs to no group. */
export const getStepDisplay = (
  step: StepDefinition<string>,
): {
  title: string;
  description: string;
  icon: IconName;
  tone: StepTone;
  group: string | undefined;
} => {
  if (step.kind === "for-each") {
    return {
      title: forEachListing.label,
      description: step.description,
      icon: forEachListing.icon,
      tone: getActionTone(forEachListing),
      group: actionGroups[forEachListing.groupId].label,
    };
  }

  const addable = findAddableAction(step.actionDefinitionId);

  const definition = getActionDefinition(step.actionDefinitionId);

  return {
    title: addable?.label ?? definition?.name ?? step.actionDefinitionId,
    description: step.description,
    icon: addable?.icon ?? "lightning",
    tone: addable ? getActionTone(addable) : "neutral",
    group: addable ? actionGroups[addable.groupId].label : undefined,
  };
};
