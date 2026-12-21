import { upperFirst } from "lodash";

import { getNameLabel } from "./name-label";

import type { IconName } from "@hashintel/ds-components";
import type {
  FlowInputDefinition,
  PayloadKind,
} from "@local/hash-isomorphic-utils/flows/types";

/** A flow input as people read it: its label, or else its name. */
export const getFlowInputLabel = ({
  label,
  name,
}: Pick<FlowInputDefinition, "label" | "name">) => label ?? getNameLabel(name);

/** `plural` only where adding an "s" by the usual rules reads wrong. */
const kindDisplays: Record<
  PayloadKind,
  { label: string; plural?: string; icon: IconName }
> = {
  ActorType: { label: "actor type", icon: "user" },
  Aggregation: { label: "aggregation", icon: "chartBar" },
  Boolean: {
    label: "true or false",
    plural: "true or false values",
    icon: "squareCheck",
  },
  Category: { label: "category", icon: "layer" },
  Date: { label: "date", icon: "calendar" },
  DateTime: {
    label: "date and time",
    plural: "dates and times",
    icon: "calendarClock",
  },
  Duration: { label: "duration", icon: "clock" },
  EntityId: { label: "entity", icon: "asterisk" },
  EntityProperty: { label: "entity property", icon: "bracketsCurly" },
  EntityQuery: { label: "entity query", icon: "search" },
  FailedEntityProposal: { label: "failed entity proposal", icon: "warning" },
  FilterCondition: { label: "filter condition", icon: "filter" },
  FormattedText: { label: "formatted text", icon: "fileLines" },
  GoogleAccountId: { label: "Google account", icon: "user" },
  GoogleSheet: { label: "Google Sheet", icon: "fileSpreadsheet" },
  Number: { label: "number", icon: "oneHundred" },
  PersistedEntityMetadata: { label: "saved entity", icon: "asterisk" },
  PersonAttributes: { label: "person attributes", icon: "user" },
  PersonFilter: { label: "person filter", icon: "filter" },
  PropertyObjectWithMetadata: {
    label: "entity properties",
    icon: "bracketsCurly",
  },
  PropertyPatch: { label: "property change", icon: "edit" },
  ProposedEntity: { label: "proposed entity", icon: "asterisk" },
  ProposedEntityWithResolvedLinks: {
    label: "proposed entity",
    icon: "asterisk",
  },
  SortKey: { label: "sort order", icon: "sortDown" },
  Text: { label: "text", icon: "text" },
  TextTransform: { label: "text transform", icon: "text" },
  VersionedUrl: { label: "type", icon: "shapes" },
  WebPage: { label: "web page", icon: "file" },
  WebSearchResult: { label: "web search result", icon: "search" },
};

/** "entity" → "entities", "sheet" → "sheets"; words ending in s, x, ch, sh or text stay as they are. */
const pluralize = (noun: string) =>
  /[^aeiou]y$/i.test(noun)
    ? `${noun.slice(0, -1)}ies`
    : /(s|x|ch|sh|text)$/i.test(noun)
      ? noun
      : `${noun}s`;

/**
 * The kind of a value in lower case, e.g. "date". An array names its kind's plural with a capital, as a list of entities
 * names its type: "list of Dates", which reads "List of Dates" at the start of a sentence.
 */
export const getKindLabel = ({
  payloadKind,
  array,
}: {
  payloadKind: PayloadKind;
  array: boolean;
}) => {
  const { label, plural } = kindDisplays[payloadKind];

  return array ? `list of ${upperFirst(plural ?? pluralize(label))}` : label;
};

/** A list shows its items' icon. Entities take the asterisk either way, which has no plural form. */
export const getKindIcon = ({
  payloadKind,
}: {
  payloadKind: PayloadKind;
}): IconName => kindDisplays[payloadKind].icon;

/** "a date", "an entity". */
export const withArticle = (noun: string) =>
  `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
