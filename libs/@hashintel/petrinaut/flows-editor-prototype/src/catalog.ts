/**
 * What the Add node picker offers, and how each step looks. Inputs and outputs come from the engine's action
 * definitions (or the mocks); titles, icons and categories are design choices the engine has no field for.
 */
import { actionDefinitions } from "./engine";
import {
  type EditorPayloadKind,
  isMockActionDefinitionId,
  mockActionDefinitions,
} from "./mock-action-definitions";
import { entityIcon } from "./kind-icon";
import { findPropertyType, mockSenders } from "./mock-graph";
import { prdBlocks, type PrdSource } from "./mock-prd-ports";
import { switchPorts, switchTake } from "./switch-flags";

import type { IconName } from "@hashintel/ds-components";

export type InputView = {
  name: string;
  label: string;
  /** From the draft PRD: the sources the picker offers, and when the input is required. */
  sources?: PrdSource[];
  rule?: string;
  description?: string;
  array: boolean;
  required: boolean;
  hasDefault: boolean;
  /** `null` for an input whose kind comes from another input (`kindFrom`). */
  kinds: readonly EditorPayloadKind[] | null;
  kindFrom?: string;
  /** Field kinds v2: what a `Text` input holds when it is not human text, which picks its control. */
  format?: InputFormat;
  /** Field kinds v2 F5: the choices of an option input (a select). */
  options?: { value: string; text: string }[];
  /** The entity type an entity input or list picks from, by title ("Person"). */
  entityTypeTitle?: string;
  /** How the panel sizes this input; unset means the default for its kind (`inputSizeOf`). Mirrors PR 10550's optional `size` on a Text input's action definition. */
  size?: InputSize;
  /** Offered as chips of references from earlier steps (the list field's reference mode), whatever the kind. */
  references?: boolean;
  /** MOCK: the value the field shows while the step holds none (Find entities' Sort and Limit, Figma J2.12). */
  shownDefault?: string | number;
};

/** Short: one line beside the label. Medium: a two-line box with Expand. Long: its own line, grows with its text. */
export type InputSize = "short" | "medium" | "long";

export type InputFormat = "email" | "url" | "file";

export type OutputView = {
  name: string;
  label: string;
  description?: string;
  array: boolean;
  required: boolean;
  payloadKind?: EditorPayloadKind;
  kindFrom?: string;
  kindDeclaredBy?: string;
};

export type Category =
  | "Entities"
  | "Logic"
  | "AI"
  | "Files and web"
  | "Messages";

/** The groups people browse. AI is parked (ledger, 21 Oct: manual journeys only), so its steps are not offered. */
export const categories: Category[] = [
  "Entities",
  "Logic",
  "Files and web",
  "Messages",
];

/** Whether a step is offered in the picker and the library (its group is browsable). */
export const isOffered = (entry: { category: Category }) =>
  categories.includes(entry.category);

export type Origin =
  | { kind: "engine" }
  | { kind: "open-pr"; pr: number }
  | { kind: "mock"; why: string };

export type CatalogEntry = {
  /** The action definition id, or `forEach` for the group step. */
  id: string;
  title: string;
  description: string;
  category: Category;
  icon: IconName;
  /** D21 grammar: orange for Fetch file, If and Ask a person; green for other actions. */
  tone: "green" | "orange";
  origin: Origin;
  inputs: InputView[];
  outputs: OutputView[];
  /** For a step whose outputs are branches: the outputs drawn as ports, in order. */
  ports?: { outputName: string; label: string }[];
};

export const humanize = (name: string) => {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/Id\b/g, "")
    .trim()
    .toLowerCase();
  return (words.charAt(0).toUpperCase() + words.slice(1)).replace(
    /\burl\b/gi,
    "URL",
  );
};

type Presentation = Pick<CatalogEntry, "title" | "category" | "icon"> & {
  tone?: CatalogEntry["tone"];
  ports?: CatalogEntry["ports"];
};

/**
 * The actions the picker shows, with the team's names for them (Find entities, Fetch file). Actions left out are
 * the research and dashboard actions, which are steps of HASH's own AI flows rather than building blocks.
 */
const presentation: Record<string, Presentation> = {
  queryEntities: {
    title: "Find entities",
    category: "Entities",
    icon: "search",
  },
  readEntity: { title: "Read entity", category: "Entities", icon: "memoCircleCheck" },
  createEntity: {
    title: "Create entity",
    category: "Entities",
    icon: "squarePlus",
  },
  updateEntity: {
    title: "Update entity",
    category: "Entities",
    icon: "pencil",
  },
  if: {
    title: "If",
    category: "Logic",
    icon: "diagramSubtask",
    tone: "orange",
    ports: [
      { outputName: "true", label: "Yes" },
      { outputName: "false", label: "No" },
    ],
  },
  filterList: { title: "Filter list", category: "Logic", icon: "filter" },
  find: { title: "Find in list", category: "Logic", icon: "bullseye" },
  orderBy: { title: "Order by", category: "Logic", icon: "sortDown" },
  takeFirst: { title: "Take first", category: "Logic", icon: "list" },
  aggregate: { title: "Aggregate", category: "Logic", icon: "function" },
  draftMessage: {
    title: "Draft message",
    category: "Messages",
    icon: "sparkles",
  },
  answerQuestion: {
    title: "Answer question",
    category: "AI",
    icon: "thoughtBubble",
  },
  getWebPageSummary: {
    title: "Summarize web page",
    category: "AI",
    icon: "fileLines",
  },
  getFileFromUrl: {
    title: "Fetch file",
    category: "Files and web",
    icon: "download",
    tone: "orange",
  },
  getWebPageByUrl: {
    title: "Get web page",
    category: "Files and web",
    icon: "externalLink",
  },
  webSearch: {
    title: "Web search",
    category: "Files and web",
    icon: "microscope",
  },
  sendEmail: { title: "Send email", category: "Messages", icon: "at" },
  requestReview: {
    title: "Ask a person",
    category: "Messages",
    icon: "user",
    tone: "orange",
    ports: [
      { outputName: "approved", label: "Approved" },
      { outputName: "rejected", label: "Rejected" },
    ],
  },
};

const fromEngine = (id: string): CatalogEntry | null => {
  const look = presentation[id];
  if (!look) {
    return null;
  }

  if (isMockActionDefinitionId(id)) {
    const mock = mockActionDefinitions[id];
    return {
      id,
      ...look,
      tone: look.tone ?? "green",
      description: mock.description,
      origin: mock.origin,
      inputs: mock.inputs.map((input) => ({
        name: input.name,
        label: humanize(input.name),
        description: input.description,
        array: input.array,
        required: input.required,
        hasDefault: !!input.hasDefault,
        kinds: input.oneOfPayloadKinds,
      })),
      outputs: mock.outputs.map((output) => ({
        name: output.name,
        label: humanize(output.name),
        description: output.description,
        array: output.array,
        required: output.required,
        payloadKind: "payloadKind" in output ? output.payloadKind : undefined,
        kindDeclaredBy:
          "kindDeclaredBy" in output ? output.kindDeclaredBy : undefined,
      })),
    };
  }

  const definition = (
    actionDefinitions as unknown as Record<
      string,
      (typeof actionDefinitions)["if"] | undefined
    >
  )[id];
  if (!definition) {
    return null;
  }

  return {
    id,
    ...look,
    tone: look.tone ?? "green",
    description: definition.description,
    origin: { kind: "engine" },
    inputs: definition.inputs.map((input) => ({
      name: input.name,
      label: humanize(input.name),
      description: input.description,
      array: input.array,
      required: input.required,
      hasDefault: input.default !== undefined,
      kinds: "oneOfPayloadKinds" in input ? input.oneOfPayloadKinds : null,
      kindFrom: "kindFrom" in input ? input.kindFrom : undefined,
    })),
    outputs: definition.outputs.map((output) => ({
      name: output.name,
      label: humanize(output.name),
      description: output.description,
      array: output.array,
      required: output.required,
      payloadKind: "payloadKind" in output ? output.payloadKind : undefined,
      kindFrom: "kindFrom" in output ? output.kindFrom : undefined,
    })),
  };
};

export const forEachEntry: CatalogEntry = {
  id: "forEach",
  title: "For each",
  description:
    "Run the steps inside once per item of a list, in parallel, and collect one output from every item.",
  category: "Logic",
  icon: "rotate",
  tone: "green",
  origin: { kind: "engine" },
  inputs: [],
  outputs: [],
};

/**
 * Field kinds v2 (ops `field-kinds.md`): the engine types these inputs as `Text` or a bare list, but their data type
 * picks a narrower control. Keyed `actionId.inputName`.
 */
const inputHints: Record<
  string,
  Pick<InputView, "format" | "options" | "entityTypeTitle" | "references">
> = {
  "draftMessage.context": { references: true },
  "draftMessage.entities": { references: true },
  "sendEmail.to": { format: "email" },
  "sendEmail.cc": { format: "email" },
  "sendEmail.senderAddress": { options: mockSenders },
  "sendEmail.attachments": { format: "file" },
  "requestReview.people": { entityTypeTitle: "Person" },
  "getWebPageByUrl.url": { format: "url" },
  "getFileFromUrl.url": { format: "url" },
};

/**
 * The action definitions' optional `size` on a Text input (hashintel/hash#10550, FE-2285): free text is long by its
 * kind, so only the inputs that should be shorter are listed. Keyed `actionId.inputName`.
 */
const inputSizes: Record<string, InputSize> = {
  "draftMessage.instructions": "medium",
  "draftMessage.subject": "short",
  "sendEmail.subject": "short",
  "requestReview.instructions": "medium",
  "getFileFromUrl.displayName": "short",
  "getFileFromUrl.description": "medium",
  "webSearch.query": "short",
  "answerQuestion.question": "medium",
  "answerQuestion.prompt": "medium",
};

const withHints = (entry: CatalogEntry): CatalogEntry => ({
  ...entry,
  inputs: entry.inputs.map((input) => ({
    ...input,
    ...inputHints[`${entry.id}.${input.name}`],
    ...(inputSizes[`${entry.id}.${input.name}`]
      ? { size: inputSizes[`${entry.id}.${input.name}`] }
      : {}),
  })),
});

/** Lays the draft PRD's port names, descriptions, sources and rules over the engine's inputs and outputs. */
const withPrdPorts = (entry: CatalogEntry): CatalogEntry => {
  const prd = prdBlocks[entry.id];
  if (!prd) {
    return entry;
  }
  return {
    ...entry,
    inputs: entry.inputs.map((input) => {
      const port = prd.inputs[input.name];
      return port
        ? {
            ...input,
            label: port.label,
            description: port.description,
            sources: port.sources,
            rule: port.rule,
          }
        : input;
    }),
    outputs: entry.outputs.map((output) => {
      const port = prd.outputs[output.name];
      return port
        ? { ...output, label: port.label, description: port.description }
        : output;
    }),
  };
};

/**
 * Draft message's designed panel has one output, Message: the engine's body, with no separate subject. Its inputs
 * keep the engine's names (Instructions, Context, Entities) over the PRD block's "Prompt" and "Context entities".
 */
const withDesignedPanel = (entry: CatalogEntry): CatalogEntry =>
  entry.id === "draftMessage"
    ? {
        ...entry,
        outputs: entry.outputs
          .filter((output) => output.name === "body")
          .map((output) => ({ ...output, label: "Message" })),
      }
    : entry;

/**
 * MOCK: Find entities' Sort and Limit (Figma J2.12; the engine's Find entities has them built in, Kostandin, Slack
 * #hash-app 2 Dec 08:55, but `main`'s definition lists neither). Sort offers only what J2.12 shows, "Not sorted";
 * Limit shows 100.
 */
const withFindSortAndLimit = (entry: CatalogEntry): CatalogEntry =>
  entry.id === "queryEntities"
    ? {
        ...entry,
        inputs: [
          ...entry.inputs,
          {
            name: "sortBy",
            label: "Sort",
            array: false,
            required: false,
            hasDefault: true,
            kinds: ["Text"],
            options: [{ value: "none", text: "Not sorted" }],
            shownDefault: "none",
          },
          {
            name: "limit",
            label: "Limit",
            array: false,
            required: false,
            hasDefault: true,
            kinds: ["Number"],
            shownDefault: 100,
          },
        ],
      }
    : entry;

export const catalog: CatalogEntry[] = [
  ...Object.keys(presentation).flatMap((id) => {
    const entry = fromEngine(id);
    return entry ? [withDesignedPanel(withFindSortAndLimit(withHints(withPrdPorts(entry))))] : [];
  }),
  forEachEntry,
];

/**
 * MOCK, `?nodepaths=` (5 Nov): a Switch for the `node-paths` demo flow only. The engine has no Switch yet and the
 * picker does not list it: one condition per case, checked top to bottom, then Default (Ciarán, 5 Nov). The demo's
 * cases route a batch by its supplier's region.
 */
export const switchEntry: CatalogEntry = {
  id: "switch",
  title: "Switch",
  description:
    "Send the run down the first path whose condition matches, or Default when none does.",
  category: "Logic",
  icon: "diagramNested",
  tone: "orange",
  origin: { kind: "mock", why: "The engine has no Switch yet." },
  inputs: [],
  outputs: [],
  ports: switchPorts(switchTake),
  // `?switch=s4`: no Switch step; the step in its place finds the batch's supplier and splits by Region.
  ...(switchTake === "s4"
    ? { title: "Find entities", icon: "search", tone: "green" as const }
    : {}),
};

// Switch is listed with the other steps, under Flow control (Lead's call, 20 Nov build B).
catalog.push(switchEntry);

export const getCatalogEntry = (id: string): CatalogEntry | undefined =>
  catalog.find((entry) => entry.id === id) ??
  (id === switchEntry.id ? switchEntry : undefined);

/**
 * "Recommended" on an empty flow: popular first steps (Dei, 20 Oct). The real rule belongs in a PRD; this list is
 * a stand-in.
 */
export const popularFirstSteps = ["queryEntities", "readEntity", "forEach"];

/**
 * The groups the picker's Browse all and the Add tab list, in the order J0.6 draws them, each with the steps Figma
 * puts in it, in Figma's order (J0.6 Entities, J1.5 Flow control). Read entity stays under Entities: Monthly supplier
 * review uses it.
 */
export const stepGroups: Array<{
  name: string;
  icon: IconName;
  ids: string[];
}> = [
  { name: "People", icon: "user", ids: ["requestReview"] },
  { name: "Messages", icon: "at", ids: ["sendEmail", "draftMessage"] },
  { name: "Documents", icon: "download", ids: ["getFileFromUrl"] },
  {
    name: "Entities",
    icon: entityIcon,
    ids: ["queryEntities", "readEntity", "createEntity", "updateEntity"],
  },
  {
    name: "Lists",
    icon: "filter",
    ids: ["filterList", "find", "orderBy", "takeFirst", "aggregate"],
  },
  {
    name: "Flow control",
    icon: "rotate",
    ids: ["if", "switch", "forEach"],
  },
];

/** A group's steps among `entries`, in the group's order. */
export const groupEntries = (
  group: (typeof stepGroups)[number],
  entries: CatalogEntry[],
) => group.ids.flatMap((id) => entries.filter((entry) => entry.id === id));

type OutputOwner = {
  actionDefinitionId: string;
  inputs: Record<string, { kind: string; payload?: { value?: unknown } }>;
};

/**
 * A step's outputs by their real names. A Read entity step's one output is the property it reads, so it takes that
 * property's name ("Certificate link", "Name") instead of the catalog's generic "Property value".
 */
export const stepOutputs = (step: OutputOwner): OutputView[] => {
  const outputs = getCatalogEntry(step.actionDefinitionId)?.outputs ?? [];
  if (step.actionDefinitionId !== "readEntity") {
    return outputs;
  }
  const property = step.inputs.property;
  const baseUrl =
    property?.kind === "constant"
      ? (property.payload?.value as { propertyTypeBaseUrl?: string } | null)
          ?.propertyTypeBaseUrl
      : undefined;
  const title = findPropertyType(baseUrl)?.title;
  return title
    ? outputs.map((output) =>
        output.name === "value" ? { ...output, label: title } : output,
      )
    : outputs;
};

/** The labels Figma uses where the draft PRD's or the humanized name differs; the panel and Used in both read them. */
export const inputLabels: Record<string, string> = {
  "sendEmail.to": "To",
  "getFileFromUrl.url": "URL",
  "getWebPageByUrl.url": "URL",
  "draftMessage.instructions": "Instructions",
  "draftMessage.context": "Context",
  "draftMessage.entities": "Entities",
  "filterList.items": "List",
  "find.items": "List",
  "orderBy.items": "List",
  "takeFirst.items": "List",
  "aggregate.items": "List",
};
