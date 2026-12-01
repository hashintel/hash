import { Asterisk, Box } from "lucide-react";
import { entityIcon } from "./kind-icon";
import { useEffect, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  Button,
  Chip,
  Icon,
  IconProvider,
  type IconName,
  type ItemOrGroup,
  Menu,
  type MenuItem,
  Tooltip,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { Select } from "./fill-select";
import {
  type CatalogEntry,
  getCatalogEntry,
  type InputSize,
  type InputView,
} from "./catalog";
import {
  collapsePath,
  ConditionBuilder,
  tokenPath,
  VariableIcon,
} from "./condition-builder";
import {
  type DraftActionStep,
  type EditorDocument,
  entityTypeOf,
  fieldKey,
  stepLabel,
  stepTitle,
  findStep,
  type QueryDraft,
  type RefFallback,
  type RefSource,
  setInputSource,
  type TemplatePart,
  VALUE_SUBJECT,
} from "./document";
import { useEditor, useSourceHover } from "./editor-context";
import {
  ChipHoverLayer,
  FallbackPopover,
  type HoveredChip,
  InlineChip,
  refStatus,
  TemplatePreview,
} from "./inline-chips";
import { iconPackTake } from "./icon-take";
import { lastRunCount, ListSourceBlock } from "./list-source";
import { ownLine, outputType } from "./own-line";
import { TypePill } from "./type-pill";
import { MenuRow, tileMenu, type TiledItem, iconRowsStyle } from "./menu-rows";
import {
  findEntityType,
  findPropertyType,
  type MockPropertyType,
  mockEntities,
  mockEntityTypes,
  mockFiles,
  mockPeopleEmails,
  mockSenders,
} from "./mock-graph";
import { PropertyName, PropertyPath } from "./property-path";
import { RefChipText, refLook, RefPath, refText } from "./ref-path";
import { OpenMenu } from "./open-menu";
import { describeSource, getSourceShape, sourceOptions } from "./shapes";
import { entityChoices, SearchHeader, SourceMenu, type TypedChoice } from "./source-menu";
import {
  errorTextStyle,
  firstAndMore,
  isEmail,
  isTypedKind,
  TypedValue,
} from "./typed-value";
import {
  keyStyle,
  kindLabel,
  mutedTextStyle,
  PropertyRow,
  selectTriggerStyle,
  SourceSelectTrigger,
} from "./ui";

import type { StepInputSource } from "./engine";
import { PersonAvatar, personName } from "./person-avatar";

type FieldProps = {
  step: DraftActionStep;
  input: InputView;
  entry: CatalogEntry;
};

/* ---------------------------------------------------------------------------------------------------------------- */

const ownerLook = (document: EditorDocument, source: StepInputSource) => {
  if (source.kind === "flow-input") {
    // A flow input lives on Start: Start's outline play icon.
    return {
      icon: "play" as const,
      tone: "neutral" as const,
      owner: "Start",
    };
  }
  if (source.kind === "step-output") {
    const step = findStep(document, source.stepId)?.step;
    const entry =
      step?.kind === "action"
        ? getCatalogEntry(step.actionDefinitionId)
        : undefined;
    return {
      icon: entry?.icon ?? ("rotate" as const),
      tone: entry?.tone ?? ("green" as const),
      owner: step ? stepLabel(step) : source.stepId,
    };
  }
  return null;
};

/**
 * A variable token: the DS `Chip` as Figma's `Chips` draws it (grey, round, md, `_showLeftIcon` with the source
 * step's icon). The text is step name first, a long path's middle collapsed to "…"; the hover shows the whole path.
 */
/** Hovering a reference highlights the card it comes from on the canvas. */
const SourceHover = ({
  source,
  stepId,
  children,
  listSlot = false,
}: {
  source: StepInputSource;
  stepId: string;
  children: React.ReactNode;
  /** A reference in a list field: leaves room for the field's "+" on its line. */
  listSlot?: boolean;
}) => (
  <span
    data-ref-slot={listSlot || undefined}
    className={css({ display: "inline-flex", minWidth: "[0]", maxWidth: "[100%]" })}
    {...useSourceHover(source, stepId)}
  >
    {children}
  </span>
);

/** t2: a field's reference as its text, for the hover: `Step › Output`. */
export const refHover = (
  document: EditorDocument,
  source: StepInputSource,
  stepId: string,
) => {
  const look = refLook(document, source, stepId);
  return look ? refText(look) : tokenPath(document, source, stepId).join(" › ");
};

/** t2: inside a select trigger, the source step's hue tile, then `Step › Output`, the step name cut first. */
export const RefField = ({
  source,
  stepId,
}: {
  source: StepInputSource;
  stepId: string;
}) => {
  const { document } = useEditor();
  const look = refLook(document, source, stepId);
  return look ? (
    <RefPath look={look} />
  ) : (
    <>{collapsePath(tokenPath(document, source, stepId))}</>
  );
};

/** A list field's reference chip text: the whole path as one line, cut at its END with an ellipsis; the chip's tooltip has it all. */
const endCutStyle = css({
  display: "inline-block",
  verticalAlign: "top",
  minWidth: "[0]",
  maxWidth: "[100%]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const ListRefText = ({
  document,
  item,
  stepId,
}: {
  document: EditorDocument;
  item: StepInputSource;
  stepId: string;
}) => <span className={endCutStyle}>{refHover(document, item, stepId)}</span>;

/** The tooltip's trigger shrinks with the field, so a long path is cut inside it. */
const refTipStyle = css({ "&[class]": { display: "flex", minWidth: "[0]", maxWidth: "[100%]" } });

/** A reference chip in a list field: no ×; hover shows "…" with Change and Remove (registry "Reference pill"). */
const refChipWrapStyle = css({
  position: "relative",
  display: "inline-flex",
  minWidth: "[0]",
  maxWidth: "[100%]",
  "& > div": { minWidth: "[0]", maxWidth: "[100%]", flexWrap: "nowrap" },
  "& > div > span:last-child": { flex: "[0 1 auto]", minWidth: "[0]" },
  "& [data-ref-more]": {
    position: "absolute",
    top: "[1px]",
    bottom: "[1px]",
    right: "[1px]",
    display: "none",
    alignItems: "center",
    justifyContent: "flex-end",
    width: "[28px]",
    paddingRight: "[4px]",
    border: "none",
    cursor: "pointer",
    borderTopRightRadius: "[5px]",
    borderBottomRightRadius: "[5px]",
    background: "[linear-gradient(to right, transparent, var(--colors-neutral-bg-solid-subtle) 10px)]",
    color: "neutral.fg.link",
  },
  "&:hover [data-ref-more], &:focus-within [data-ref-more], & [data-ref-more][aria-expanded=true]": { display: "flex" },
});

const TokenChip = ({
  source,
  stepId,
  onClick,
  onRemove,
}: {
  source: StepInputSource;
  stepId: string;
  onClick: () => void;
  /** Left out where the row's own clear × removes the value (Update entity's property rows). */
  onRemove?: () => void;
}) => {
  const { document, ui } = useEditor();
  const parts = tokenPath(document, source, stepId);
  const look = refLook(document, source, stepId);
  return (
    <Tooltip content={look ? refText(look) : parts.join(" › ")}>
      <SourceHover source={source} stepId={stepId}>
        <Chip
          // Square md, as references inside text (26 Oct chip rule, L141; 11 Nov convergence A4).
          size="md"
          color="grey"
          prefix={{
            iconName: ownerLook(document, source)?.icon ?? "rotate",
            variant: "naked",
          }}
          onClick={onClick}
          // J2's Figma frame draws the item chip with no ×.
          removeable={
            !onRemove || (ui.plainQuery && source.kind === "item")
              ? false
              : { onRemove, "aria-label": "Clear" }
          }
        >
          {look ? <RefChipText look={look} /> : collapsePath(parts)}
        </Chip>
      </SourceHover>
    </Tooltip>
  );
};

/** D27 A: how a value is read, under its token, only when it is read in a special way (the token names the step). */
const SourceLine = ({ source }: { source: StepInputSource }) => {
  const notes = [
    "wrap" in source && source.wrap ? "As a list of one" : null,
  ].filter(Boolean);
  if (notes.length === 0) {
    return null;
  }
  return (
    <span className={css({ textStyle: "xs", color: "neutral.fg.muted" })}>
      {notes.join(" · ")}
    </span>
  );
};

const useFieldMenu = (stepId: string, inputName: string) => {
  const { ui, setUi } = useEditor();
  const open =
    ui.openField?.stepId === stepId &&
    ui.openField.inputName === inputName &&
    ui.openField.mode === "menu";
  return {
    open,
    setOpen: (next: boolean) =>
      setUi((current) => ({
        ...current,
        openField: next ? { stepId, inputName, mode: "menu" } : null,
      })),
  };
};

/** The entity type an input names by title (`InputView.entityTypeTitle`), as a base URL. */
const entityTypeFor = (input: InputView) =>
  input.entityTypeTitle
    ? mockEntityTypes.find((type) => type.title === input.entityTypeTitle)
        ?.baseUrl
    : undefined;

/**
 * The kind a field's own control edits: its one payload kind when that kind has a control, or `Text` for an option
 * field. An input that takes several kinds (If's value) is picked from earlier steps only.
 */
const ownKind = (input: InputView) => {
  const kinds = input.kinds ?? [];
  if (input.options) {
    return "Text";
  }
  return kinds.length === 1 && isTypedKind(kinds[0]) ? kinds[0] : undefined;
};

/** What an empty optional field reads inside itself, in the control's own placeholder grey (OPT-PLACEHOLDER). */
const optionalPlaceholder = "Optional";

const typedSelect = (
  options: InputView["options"],
  kind: string | undefined,
  value: unknown,
  entityTypeBaseUrl?: string,
): { choices: TypedChoice[]; placeholder: string; icon?: IconName } | undefined => {
  if (options) {
    return {
      choices: options.map((option) => ({
        label: option.text,
        source: {
          kind: "constant",
          payload: { kind: "Text", value: option.value },
        },
        selected: value === option.value,
      })),
      placeholder: "Choose…",
    };
  }
  if (kind === "VersionedUrl") {
    return {
      choices: mockEntityTypes.map((entityType) => ({
        label: entityType.title,
        source: {
          kind: "constant",
          payload: { kind: "VersionedUrl", value: entityType.entityTypeId },
        },
        selected: value === entityType.entityTypeId,
      })),
      placeholder: "Choose a type",
      // An entity type reads with the asterisk, as on Find entities.
      icon: entityIcon,
    };
  }
  if (kind === "EntityId") {
    const entityType = findEntityType(entityTypeBaseUrl);
    const matchingIds = entityTypeBaseUrl
      ? new Set<unknown>(
          mockEntities
            .filter((entity) => entity.entityTypeBaseUrl === entityTypeBaseUrl)
            .map((entity) => entity.entityId),
        )
      : undefined;
    const choices = entityChoices().flatMap((choice) =>
      choice.source.kind === "constant" &&
      (!matchingIds || matchingIds.has(choice.source.payload.value))
        ? [{ ...choice, selected: value === choice.source.payload.value }]
        : [],
    );
    return {
      choices,
      placeholder: entityType
        ? `Choose a ${entityType.title.toLowerCase()}`
        : "Choose an entity",
    };
  }
  return undefined;
};

/* The DS Select's clear ×: a 10 px stroked cross left of the arrow, shown on hover or focus while a value is picked
   (value-menu-mixed-rows todo, 1 Dec; condition-row-menu A2). It replaces the menu's "Clear" row. */
const clearWrapStyle = css({
  position: "relative",
  "&:hover [data-part=clear], &:focus-within [data-part=clear], &[data-open] [data-part=clear]": { opacity: "1", visibility: "visible" },
});
const clearButtonStyle = css({
  position: "absolute",
  top: "[50%]",
  right: "[32px]",
  transform: "translateY(-50%)",
  display: "flex",
  alignItems: "center",
  padding: "[5px]",
  opacity: "0",
  visibility: "hidden",
  transition: "[opacity 0.08s ease]",
  color: "neutral.s110",
  cursor: "pointer",
  _hover: { color: "neutral.s125" },
  "& svg": { width: "[10px]", height: "[10px]", overflow: "visible", strokeWidth: "[1px]" },
});

/** The Select's clear × on a control with no arrow (a reference chip or a typed value): 8 px in from its right edge. */
const ClearWrap = ({
  label,
  onClear,
  children,
}: {
  label: string;
  onClear: () => void;
  children: React.ReactNode;
}) => (
  <div className={clearWrapStyle} data-select-clear>
    {children}
    <button
      type="button"
      data-part="clear"
      className={cx(clearButtonStyle, css({ "&[class]": { right: "[8px]" } }))}
      aria-label={`Clear ${label}`}
      onClick={onClear}
    >
      <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
        <path d="M0 0L10 10M10 0L0 10" vectorEffect="non-scaling-stroke" />
      </svg>
    </button>
  </div>
);

const TypedSelectTrigger = ({
  label,
  select,
  placeholder,
  onClick,
  onClear,
  open,
}: {
  label: string;
  select: NonNullable<ReturnType<typeof typedSelect>>;
  placeholder?: string;
  onClick: () => void;
  onClear?: () => void;
  /** The menu is open: the × shows, as on a focused DS Select. */
  open?: boolean;
}) => {
  const picked = select.choices.some((choice) => choice.selected);
  const trigger = (
  <button
    type="button"
    className={selectTriggerStyle}
    aria-label={label}
    data-placeholder={
      select.choices.some((choice) => choice.selected) ? undefined : ""
    }
    data-typed-select
    onClick={onClick}
  >
    <span
      className={
        select.icon
          ? css({ display: "flex", alignItems: "center", gap: "1.5" })
          : undefined
      }
    >
      {select.icon && select.choices.some((choice) => choice.selected) ? (
        <Icon name={select.icon} size="xs" />
      ) : null}
      {select.choices.find((choice) => choice.selected)?.label ??
        placeholder ??
        select.placeholder}
    </span>
    <Icon name="chevronDown" size="sm" />
  </button>
  );
  return onClear && picked ? (
    <div className={clearWrapStyle} data-open={open || undefined} data-select-clear>
      {trigger}
      <button type="button" data-part="clear" className={clearButtonStyle} aria-label="Clear input" onClick={onClear}>
        <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor">
          <path d="M0 0L10 10M10 0L0 10" vectorEffect="non-scaling-stroke" />
        </svg>
      </button>
    </div>
  ) : (
    trigger
  );
};

export const ValueField = ({ step, input, entry }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const anchorRef = useRef<HTMLDivElement>(null);
  const { open, setOpen } = useFieldMenu(step.stepId, input.name);
  const source = step.inputs[input.name];
  const kinds = input.kinds ?? [];
  const typedKind = ownKind(input);

  const set = (next: StepInputSource | null) =>
    setDocument((current) =>
      setInputSource(current, step.stepId, input.name, next),
    );

  const isSender =
    step.actionDefinitionId === "sendEmail" && input.name === "senderAddress";
  const value = source?.kind === "constant" ? source.payload.value : undefined;
  // An optional field says so inside itself while it is empty (required-marks, OPT-PLACEHOLDER).
  const optionalHint = input.required ? undefined : optionalPlaceholder;
  const select = typedSelect(
    isSender ? mockSenders : input.options,
    typedKind,
    value,
    entityTypeFor(input),
  );
  const menuInput =
    select &&
    !isSender &&
    input.sources &&
    !input.sources.includes("Previous step")
      ? { ...input, sources: [...input.sources, "Previous step" as const] }
      : input;

  const menu = open ? (
    <SourceMenu
      anchor={anchorRef}
      stepId={step.stepId}
      input={menuInput}
      entry={entry}
      onClose={() => setOpen(false)}
      onPick={(picked) => {
        set(picked);
        setOpen(false);
      }}
      onTypeValue={
        typedKind && (!select || isSender)
          ? () => {
              set(null);
              setOpen(false);
            }
          : undefined
      }
      typedChoices={
        select?.choices ??
        (kinds.includes("EntityId") && !typedKind ? entityChoices() : [])
      }
      typedPlain={Boolean(select)}
      typedFirst={Boolean(select)}
      {...(isSender
        ? {
            typedGroupLabel: "Connected addresses",
            dataType: "Email",
          }
        : {})}
    />
  ) : null;

  if (source && source.kind !== "constant") {
    return (
      <div
        ref={anchorRef}
        className={css({ display: "flex", flexDirection: "column", gap: "1" })}
      >
        <SourceSelectTrigger
          source={source}
          stepId={step.stepId}
          hover={refHover(document, source, step.stepId)}
          onClick={() => setOpen(true)}
        >
          <RefField source={source} stepId={step.stepId} />
        </SourceSelectTrigger>
        <SourceLine source={source} />
        {menu}
      </div>
    );
  }

  if (select) {
    return (
      <div ref={anchorRef}>
        <TypedSelectTrigger
          label={input.label}
          select={select}
          placeholder={
            optionalHint ?? (isSender ? "Choose an address" : undefined)
          }
          onClick={() => setOpen(true)}
          onClear={!isSender && source ? () => set(null) : undefined}
          open={open}
        />
        {menu}
      </div>
    );
  }

  if (typedKind) {
    return (
      <TypedValue
        kind={typedKind}
        label={input.label}
        format={input.format}
        value={value}
        placeholder={optionalHint}
        onChange={(nextValue) =>
          set(
            nextValue === "" || nextValue === null || nextValue === undefined
              ? null
              : {
                  kind: "constant",
                  payload: { kind: typedKind as never, value: nextValue },
                },
          )
        }
      />
    );
  }

  return (
    <div ref={anchorRef}>
      <Button
        size="sm"
        variant="subtle"
        iconName="plus"
        onClick={() => setOpen(true)}
      >
        Choose
      </Button>
      {menu}
    </div>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Free text with "@" chips (ledger, 12–13 Oct: a trigger symbol inserts an inline chip, found by search).
 * ------------------------------------------------------------------------------------------------------------- */

/**
 * DS gap: the DS has no input that mixes typed text with inline chips. This shell copies the `input_string` md look
 * (J3 D1, Figma 553:30299) and holds the DS `Chip` that `SourceChip` draws (Figma 553:30301), as static markup.
 */
const chipWrapClass = css({
  display: "inline-flex",
  verticalAlign: "middle",
  marginX: "[1px]",
  userSelect: "all",
});

const editorClass = css({
  width: "[100%]",
  paddingX: "2.5",
  paddingY: "1",
  minHeight: "[32px]",
  textStyle: "sm",
  color: "neutral.fg.heading",
  backgroundColor: "neutral.bgSolid.min",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "neutral.bd.solid",
  borderRadius: "lg",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  outline: "none",
  _focus: {
    borderColor: "[var(--flows-sel-border)]",
    boxShadow: "[0 0 0 2px var(--flows-sel-halo)]",
  },
  "&:empty::before": {
    content: "attr(data-placeholder)",
    color: "neutral.s90",
  },
});

/** Shape B with the source step's icon (t2, 12 Nov), colour only when something is wrong (26 Oct sync; `inline-chips.tsx`). */
const makeChip = (
  part: Extract<TemplatePart, { kind: "ref" }>,
  label: (source: RefSource) => ChipFace,
) => {
  const chip = globalThis.document.createElement("span");
  const status = refStatus(part);
  chip.contentEditable = "false";
  chip.className = chipWrapClass;
  chip.dataset.ref = JSON.stringify(part.source);
  chip.dataset.tone =
    status?.tone === "broken"
      ? "red"
      : status?.tone === "warning"
        ? "yellow"
        : "grey";
  if (part.fallback) {
    chip.dataset.fallback = JSON.stringify(part.fallback);
  }
  chip.innerHTML = renderToStaticMarkup(
    <IconProvider icons={iconPackTake}>
      <InlineChip status={status} icon={label(part.source).icon}>
        {label(part.source).text}
      </InlineChip>
    </IconProvider>,
  );
  return chip;
};

/** What an inline chip shows: the step icon (grey, t2) and `Step › Output`. */
type ChipFace = { icon?: IconName; text: React.ReactNode };

const renderParts = (
  element: HTMLElement,
  parts: TemplatePart[],
  label: (source: RefSource) => ChipFace,
) => {
  element.replaceChildren(
    ...parts.map((part) =>
      part.kind === "text"
        ? globalThis.document.createTextNode(part.text)
        : makeChip(part, label),
    ),
  );
};

const readParts = (element: HTMLElement): TemplatePart[] => {
  const parts: TemplatePart[] = [];
  for (const node of element.childNodes) {
    if (node instanceof HTMLElement && node.dataset.ref) {
      parts.push({
        kind: "ref",
        source: JSON.parse(node.dataset.ref) as RefSource,
        ...(node.dataset.fallback
          ? { fallback: JSON.parse(node.dataset.fallback) as RefFallback }
          : {}),
      });
    } else {
      const text = node.textContent ?? "";
      const last = parts.at(-1);
      if (last?.kind === "text") {
        last.text += text;
      } else {
        parts.push({ kind: "text", text });
      }
    }
  }
  return parts;
};

const previewToggleStyle = css({
  alignSelf: "flex-start",
  padding: "[0]",
  border: "none",
  background: "[transparent]",
  cursor: "pointer",
  textStyle: "xs",
  color: "neutral.fg.muted",
  _hover: { color: "neutral.fg.heading", textDecoration: "underline" },
});

/** Engine notes are for engineers only: behind `?debug`, never in the default UI. */
const showEngineNotes = new URLSearchParams(globalThis.location.search).has(
  "debug",
);

const singleLineStyle: React.CSSProperties = {
  whiteSpace: "nowrap",
  overflow: "hidden",
  overflowWrap: "normal",
  textOverflow: "ellipsis",
};

export const MentionField = ({ step, input, entry }: FieldProps) => {
  const { document, setDocument, ui, setUi } = useEditor();
  const single = input.size === "short";
  const editorRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const emptyHint = input.required ? "Type, or @ to use a value" : optionalPlaceholder;
  const key = fieldKey(step.stepId, input.name);
  const stored = document.templates[key];
  const fallback = step.inputs[input.name];
  const parts: TemplatePart[] =
    stored ??
    (fallback
      ? fallback.kind === "constant"
        ? [{ kind: "text", text: String(fallback.payload.value) }]
        : [{ kind: "ref", source: fallback }]
      : []);
  const serialized = JSON.stringify(parts);
  const lastWritten = useRef<string | null>(null);
  const [mention, setMention] = useState<{ query: string } | null>(
    ui.openField?.stepId === step.stepId &&
      ui.openField.inputName === input.name &&
      ui.openField.mode === "mention"
      ? { query: "" }
      : null,
  );

  const label = (source: RefSource): ChipFace => {
    const look = refLook(document, source, step.stepId);
    return look
      ? { icon: look.icon, text: <RefChipText look={look} /> }
      : { text: collapsePath(tokenPath(document, source, step.stepId)) };
  };
  const pathOf = (source: RefSource) => {
    const look = refLook(document, source, step.stepId);
    return look
      ? [look.step, look.output]
      : tokenPath(document, source, step.stepId);
  };

  /* The chip under the pointer, its "…" menu, and the chip being changed or given a fallback, by its place among
   * the field's chips. */
  const moreRef = useRef<HTMLButtonElement>(null);
  const chipRef = useRef<HTMLElement | null>(null);
  const [hovered, setHovered] = useState<HoveredChip | null>(null);
  const [chipAction, setChipAction] = useState<{
    index: number;
    action: "menu" | "change" | "fallback";
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const refParts = parts.filter(
    (part): part is Extract<TemplatePart, { kind: "ref" }> =>
      part.kind === "ref",
  );
  const activePart =
    chipAction === null ? undefined : refParts[chipAction.index];

  /** Changes the nth chip: a new source, a fallback, or `null` to remove it (its neighbouring text joins up). */
  const updateChip = (
    index: number,
    change: Partial<Extract<TemplatePart, { kind: "ref" }>> | null,
  ) => {
    let seen = -1;
    const next: TemplatePart[] = [];
    for (const part of parts) {
      if (part.kind === "ref" && ++seen === index) {
        if (change) {
          next.push({ ...part, ...change });
        }
        continue;
      }
      const last = next.at(-1);
      if (part.kind === "text" && last?.kind === "text") {
        last.text += part.text;
      } else {
        next.push({ ...part });
      }
    }
    setDocument((current) => ({
      ...current,
      templates: { ...current.templates, [key]: next },
    }));
  };

  const chipAt = (index: number) =>
    [...(editorRef.current?.querySelectorAll<HTMLElement>("[data-ref]") ?? [])][
      index
    ] ?? null;

  const onEditorHover = (event: React.MouseEvent) => {
    const chip = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-ref]",
    );
    const field = fieldRef.current;
    if (!chip || !field || chipAction) {
      return;
    }
    const index = [
      ...(editorRef.current?.querySelectorAll("[data-ref]") ?? []),
    ].indexOf(chip);
    // The DS Chip inside the wrapper is the box to overlay.
    const box = (chip.firstElementChild ?? chip).getBoundingClientRect();
    const origin = field.getBoundingClientRect();
    setHovered({
      index,
      tone: (chip.dataset.tone as HoveredChip["tone"] | undefined) ?? "grey",
      box: {
        left: box.left - origin.left,
        top: box.top - origin.top,
        width: box.width,
        height: box.height,
      },
    });
  };

  useEffect(() => {
    const element = editorRef.current;
    if (element && serialized !== lastWritten.current) {
      renderParts(element, JSON.parse(serialized) as TemplatePart[], label);
      lastWritten.current = serialized;
    }
  });

  const commit = () => {
    const element = editorRef.current;
    if (!element) {
      return;
    }
    const next = readParts(element);
    lastWritten.current = JSON.stringify(next);
    setDocument((current) => ({
      ...current,
      templates: { ...current.templates, [key]: next },
    }));
  };

  /** Finds "@query" just before the caret. */
  const findMention = () => {
    const selection = globalThis.getSelection();
    const node = selection?.anchorNode;
    if (!selection || !node || node.nodeType !== Node.TEXT_NODE) {
      return null;
    }
    const before = (node.textContent ?? "").slice(0, selection.anchorOffset);
    const match = /@([^@\n]{0,40})$/.exec(before);
    return match
      ? {
          node,
          start: match.index,
          end: selection.anchorOffset,
          query: match[1] ?? "",
        }
      : null;
  };

  const insert = (source: StepInputSource) => {
    const element = editorRef.current;
    if (!element || source.kind === "constant") {
      return;
    }
    const found = findMention();
    const chip = makeChip({ kind: "ref", source }, label);
    const space = globalThis.document.createTextNode(" ");
    if (found) {
      const text = found.node.textContent ?? "";
      const after = globalThis.document.createTextNode(text.slice(found.end));
      found.node.textContent = text.slice(0, found.start);
      found.node.parentNode?.insertBefore(after, found.node.nextSibling);
      found.node.parentNode?.insertBefore(space, after);
      found.node.parentNode?.insertBefore(chip, space);
    } else {
      element.append(chip, space);
    }
    setMention(null);
    setUi((current) => ({ ...current, openField: null }));
    commit();
    element.focus();
    const range = globalThis.document.createRange();
    range.setStartAfter(space);
    range.collapse(true);
    globalThis.getSelection()?.removeAllRanges();
    globalThis.getSelection()?.addRange(range);
  };

  const engineValue = parts.filter(
    (part) => part.kind === "ref" || part.text.trim() !== "",
  );
  const mixed =
    engineValue.length > 1 && engineValue.some((part) => part.kind === "ref");

  return (
    <div
      ref={fieldRef}
      className={css({
        position: "relative",
        display: "flex",
        flexDirection: "column",
        // 8 px from the box to Preview (Figma Send email, 3 Nov).
        gap: "2",
      })}
      onMouseLeave={() => setHovered(null)}
    >
      <div
        ref={editorRef}
        role="textbox"
        tabIndex={0}
        aria-multiline="true"
        aria-label={input.label}
        contentEditable
        suppressContentEditableWarning
        className={editorClass}
        // A short input is one line: it does not wrap, take Enter or keep a pasted line break.
        style={single ? singleLineStyle : undefined}
        onBlur={
          single
            ? (event) => {
                const field = event.currentTarget;
                field.scrollLeft = 0;
              }
            : undefined
        }
        data-placeholder={emptyHint}
        onPaste={
          single
            ? (event) => {
                event.preventDefault();
                globalThis.document.execCommand(
                  "insertText",
                  false,
                  event.clipboardData.getData("text").replace(/\s*\n\s*/g, " "),
                );
              }
            : undefined
        }
        onInput={() => {
          const found = findMention();
          setMention(found ? { query: found.query } : null);
          commit();
        }}
        onMouseMove={onEditorHover}
        onKeyDown={(event) => {
          if (event.key === "Escape" && mention) {
            event.preventDefault();
            setMention(null);
          }
          // A new line is a "\n" in the text, so the field keeps text nodes only (no <div> per line).
          if (event.key === "Enter" && !mention) {
            event.preventDefault();
            if (!single) {
              globalThis.document.execCommand("insertText", false, "\n");
            }
          }
        }}
      />
      {hovered && !chipAction && refParts[hovered.index] ? (
        <ChipHoverLayer
          hovered={hovered}
          moreRef={moreRef}
          path={pathOf(refParts[hovered.index]!.source).join(" › ")}
          note={refStatus(refParts[hovered.index]!)?.why.split(":")[0]}
          onMore={() => {
            chipRef.current = chipAt(hovered.index);
            setChipAction({ index: hovered.index, action: "menu" });
          }}
        />
      ) : null}
      {chipAction?.action === "menu" && activePart ? (
        <OpenMenu
          label="Value"
          anchor={chipRef}
          onClose={() =>
            setChipAction((current) =>
              current?.action === "menu" ? null : current,
            )
          }
          items={[
            {
              id: "path",
              label: pathOf(activePart.source).join(" › "),
              items: [
                {
                  id: "change",
                  text: "Change",
                  onClick: () =>
                    setChipAction({
                      index: chipAction.index,
                      action: "change",
                    }),
                },
                {
                  id: "fallback",
                  text: activePart.fallback ? "Edit fallback" : "Add fallback",
                  onClick: () =>
                    setChipAction({
                      index: chipAction.index,
                      action: "fallback",
                    }),
                },
                {
                  id: "remove",
                  text: "Remove",
                  onClick: () => {
                    updateChip(chipAction.index, null);
                    setChipAction(null);
                    setHovered(null);
                  },
                },
              ],
            },
          ]}
        />
      ) : null}
      {chipAction?.action === "fallback" && activePart ? (
        <FallbackPopover
          anchor={chipRef}
          path={pathOf(activePart.source).join(" › ")}
          value={activePart.fallback}
          onChange={(fallback) => updateChip(chipAction.index, { fallback })}
          onClose={() => {
            setChipAction(null);
            setHovered(null);
          }}
        />
      ) : null}
      {chipAction?.action === "change" ? (
        <SourceMenu
          anchor={fieldRef}
          stepId={step.stepId}
          input={input}
          entry={entry}
          onClose={() => setChipAction(null)}
          onPick={(picked) => {
            if (picked.kind !== "constant") {
              updateChip(chipAction.index, { source: picked });
            }
            setChipAction(null);
            setHovered(null);
          }}
        />
      ) : null}
      {refParts.length > 0 ? (
        <div
          className={css({
            display: "flex",
            flexDirection: "column",
            gap: "2",
          })}
        >
          <button
            type="button"
            className={previewToggleStyle}
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((open) => !open)}
          >
            {previewOpen ? "Hide preview" : "Preview"}
          </button>
          {previewOpen ? (
            <TemplatePreview parts={parts} pathOf={pathOf} />
          ) : null}
        </div>
      ) : null}
      {mixed && showEngineNotes ? (
        <Tooltip content="The engine takes one value per input, so text mixed with values has no engine shape yet. Kept in the prototype's mock layer.">
          <span className={mutedTextStyle}>Text with values · mock</span>
        </Tooltip>
      ) : null}
      {mention ? (
        <SourceMenu
          anchor={fieldRef}
          stepId={step.stepId}
          input={input}
          entry={entry}
          query={mention.query}
          focusRef={editorRef}
          onClose={() => {
            setMention(null);
            setUi((current) => ({ ...current, openField: null }));
          }}
          onPick={insert}
        />
      ) : null}
    </div>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * List fields (field kinds v2, F7): never raw typed items. People and entities are picked from a searchable multi
 * select; files are uploaded or picked; emails may be typed, each checked and shown as a chip; anything else comes
 * from earlier steps. "+" opens the source menu (not "@", because emails contain "@"; ledger, 12 Oct).
 * ------------------------------------------------------------------------------------------------------------- */

type ListMode = "email" | "entity" | "file" | "reference";

/**
 * Files only for an input whose kind is a file (`format: "file"`, Send email's Attachments). An engine input that merely
 * accepts every payload kind, such as Aggregate's Items, lists files among its kinds but is not a file input.
 */
export const listModeOf = (input: InputView): ListMode => {
  const kinds = input.kinds ?? [];
  if (input.references) {
    return "reference";
  }
  if (input.format === "email") {
    return "email";
  }
  if (input.format === "file") {
    return "file";
  }
  if (kinds.length === 1 && kinds[0] === "EntityId") {
    return "entity";
  }
  return "reference";
};

/** The DS input frame at `sm` (1 px border, 8 px corners, 32 px tall), holding chips and the "+" action. */
const listFieldStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  minWidth: "[0]",
  minHeight: "[32px]",
  "& > *": { minWidth: "[0]" },
  // t2: a reference chip shrinks inside the field, its step name cut first (`ref-path.tsx`).
  "& > * > div": { minWidth: "[0]", maxWidth: "[100%]" },
  "& > [data-ref-slot]": { maxWidth: "[calc(100% - 32px)]" },
  flexWrap: "wrap",
  // Spec Error state: a red border with the one line under the field.
  "&[data-invalid]": { borderColor: "red.bd.strong" },
  paddingY: "1",
  paddingLeft: "1",
  paddingRight: "1",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "neutral.bd.solid",
  borderRadius: "lg",
  backgroundColor: "neutral.bgSolid.min",
  _hover: { borderColor: "neutral.bd.strong" },
});

/** The typing slot inside the address field: no frame of its own, it takes the rest of the line. */
const typeInlineStyle = css({
  flex: "1",
  minWidth: "[120px]",
  height: "[24px]",
  paddingX: "1.5",
  border: "none",
  outline: "none",
  background: "[transparent]",
  textStyle: "sm",
  color: "neutral.fg.heading",
  "&::placeholder": { color: "neutral.fg.muted" },
});

/** A file picked from the computer: MOCK, nothing uploads; the chip keeps its name. */
const uploadedPrefix = "upload:";

/**
 * A list of any kind from an earlier step (Aggregate's Items, Filter list's Items): one source, picked from a select
 * trigger like For each's List. The menu offers the lists from earlier steps; no files, no typing.
 */
export const ListSourceField = ({ step, input, entry }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const anchorRef = useRef<HTMLDivElement>(null);
  const { open, setOpen } = useFieldMenu(step.stepId, input.name);
  const source =
    step.inputs[input.name] ??
    document.lists[fieldKey(step.stepId, input.name)]?.[0];
  return (
    <div ref={anchorRef}>
      <SourceSelectTrigger
        source={source}
        stepId={step.stepId}
        placeholder={!source}
        hover={source ? refHover(document, source, step.stepId) : undefined}
        onClick={() => setOpen(true)}
      >
        {source ? (
          <RefField source={source} stepId={step.stepId} />
        ) : input.required ? (
          "Choose a list"
        ) : (
          optionalPlaceholder
        )}
      </SourceSelectTrigger>
      {open ? (
        <SourceMenu
          anchor={anchorRef}
          stepId={step.stepId}
          input={input}
          entry={entry}
          listsOnly
          position="bottom-start"
          onClose={() => setOpen(false)}
          onPick={(picked) => {
            setDocument((current) =>
              setInputSource(current, step.stepId, input.name, picked),
            );
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
};

export const ListField = ({ step, input, entry }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const anchorRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const { open, setOpen } = useFieldMenu(step.stepId, input.name);
  const [typing, setTyping] = useState("");
  /** Index of the reference being changed: the next pick replaces it. */
  const [changing, setChanging] = useState<number | null>(null);
  /** Email only: the field is open for typing, every address shows and wraps (Dora, 26 Oct). */
  const [editing, setEditing] = useState(false);
  const typeRef = useRef<HTMLInputElement>(null);
  const key = fieldKey(step.stepId, input.name);
  const existing = step.inputs[input.name];
  const items = document.lists[key] ?? (existing ? [existing] : []);
  const kinds = input.kinds ?? [];
  const mode = listModeOf(input);
  const typeBaseUrl = entityTypeFor(input);
  // A reference to a step that was deleted: the field takes the red border and says which step is gone.
  const brokenLabels = [
    ...new Set(
      items.flatMap((item) =>
        item.kind === "step-output" && !findStep(document, item.stepId)
          ? [document.removedLabels?.[item.stepId] ?? item.stepId]
          : [],
      ),
    ),
  ];

  const setItems = (next: StepInputSource[]) =>
    setDocument((current) => ({
      ...current,
      lists: { ...current.lists, [key]: next },
    }));

  const itemLabel = (item: StepInputSource) => {
    if (item.kind === "constant") {
      const value = String(item.payload.value);
      const known =
        mockEntities.find((candidate) => candidate.entityId === value)?.label ??
        mockFiles.find((candidate) => candidate.entityId === value)?.label ??
        mockPeopleEmails.find((candidate) => candidate.email === value)?.label;
      return known ?? value.replace(uploadedPrefix, "");
    }
    return refHover(document, item, step.stepId);
  };

  /** A typed email that fails the check stays, as a red chip (spec F7: never a silent drop). */
  const badEmail = (item: StepInputSource) =>
    mode === "email" &&
    item.kind === "constant" &&
    !isEmail(String(item.payload.value));

  /** Adds every address in the text: typed one by one, or pasted as a list ("a@x.com, b@y.com"). */
  const addTyped = (text = typing) => {
    const known = new Set(
      items.flatMap((item) =>
        item.kind === "constant" ? [String(item.payload.value)] : [],
      ),
    );
    const added = text
      .split(/[\s,;]+/)
      .map((address) => address.trim())
      .filter((address) => address !== "" && !known.has(address));
    if (added.length > 0) {
      setItems([
        ...items,
        ...[...new Set(added)].map((address): StepInputSource => ({
          kind: "constant",
          payload: { kind: "Text", value: address },
        })),
      ]);
    }
    setTyping("");
  };

  const startTyping = () => {
    setEditing(true);
    requestAnimationFrame(() => typeRef.current?.focus());
  };

  const constants = items.filter((item) => item.kind === "constant");
  const variables = items.filter((item) => item.kind !== "constant");
  const mixed =
    items.length > 1 && items.some((item) => item.kind !== "constant");

  /** A picked person (not a typed address): drawn with their avatar, as HASH's user chip. */
  const personEmail = (item: StepInputSource) =>
    mode === "email" &&
    item.kind === "constant" &&
    mockPeopleEmails.some(
      (person) => person.email === String(item.payload.value) && person.person,
    );

  const chip = (item: StepInputSource) => {
    const index = items.indexOf(item);
    const bad = badEmail(item);
    const content = (
      <Chip
        key={JSON.stringify(item)}
        size="md"
        color={bad ? "red" : "grey"}
        {...(item.kind === "constant"
          ? personEmail(item)
            ? {
                prefix: {
                  children: <PersonAvatar name={itemLabel(item)} />,
                  variant: "naked" as const,
                },
              }
            : {}
          : {
              // Square md, as every reference chip (L141; 11 Nov convergence A4).
              prefix: {
                iconName: ownerLook(document, item)?.icon ?? "rotate",
                variant: "naked" as const,
              },
            })}
        {...(item.kind === "constant"
          ? {
              removeable: {
                onRemove: () => setItems(items.filter((_, other) => other !== index)),
                "aria-label": `Remove ${itemLabel(item)}`,
              },
            }
          : {})}
      >
        {item.kind === "constant" ? (
          itemLabel(item)
        ) : (
          <ListRefText document={document} item={item} stepId={step.stepId} />
        )}
      </Chip>
    );
    return bad ? (
      <Tooltip key={JSON.stringify(item)} content="Not an email address">
        {content}
      </Tooltip>
    ) : item.kind === "constant" ? (
      content
    ) : (
      <SourceHover
        key={JSON.stringify(item)}
        source={item}
        stepId={step.stepId}
        listSlot
      >
        <Tooltip content={itemLabel(item)} openDelay="fast" className={refTipStyle}>
          <span className={refChipWrapStyle} data-ref-chip>
            {content}
            <Menu
              position="bottom-end"
              items={[
                {
                  id: "ref",
                  label: "",
                  items: [
                    {
                      id: "change",
                      text: "Change",
                      onClick: () => {
                        setChanging(index);
                        setOpen(true);
                      },
                    },
                    {
                      id: "remove",
                      text: "Remove",
                      onClick: () => setItems(items.filter((_, other) => other !== index)),
                    },
                  ],
                },
              ]}
              trigger={
                <button
                  type="button"
                  data-ref-more
                  aria-label={`More for ${itemLabel(item)}`}
                >
                  <Icon name="ellipsis" size="xs" />
                </button>
              }
            />
          </span>
        </Tooltip>
      </SourceHover>
    );
  };

  const addButton = (
    <Button
      size={mode === "entity" ? "sm" : "xs"}
      variant="ghost"
      iconName="plus"
      aria-label={`Add to ${input.label}`}
      tooltip={mode === "entity" ? "Use a list from an earlier step" : "Add"}
      onClick={() => setOpen(true)}
    />
  );

  const typedChoices =
    mode === "email"
      ? mockPeopleEmails
          .filter((person) => person.person)
          .map((person) => ({
          label: person.label,
          hint: person.email,
          source: {
            kind: "constant" as const,
            payload: { kind: "Text" as const, value: person.email },
          },
        }))
      : mode === "file"
        ? mockFiles.map((file) => ({
            label: file.label,
            source: {
              kind: "constant" as const,
              payload: { kind: "EntityId" as const, value: file.entityId },
            },
          }))
        : mode === "reference" && kinds.includes("EntityId")
          ? entityChoices()
          : [];

  return (
    <div
      className={css({ display: "flex", flexDirection: "column", gap: "1" })}
    >
      {mode === "entity" ? (
        <div
          ref={anchorRef}
          className={css({ position: "relative", display: "flex", alignItems: "center" })}
        >
          <div
            className={css({
              flex: "1",
              minWidth: "[0]",
              // Room inside the field for the trailing "+" beside the chevron.
              "& [data-part='trigger']": { paddingRight: "[60px]" },
            })}
          >
            <Select
              size="sm"
              multiple
              searchable
              renderSelectedAll={firstAndMore(
                (value) =>
                  personName(
                    mockEntities.find((entity) => entity.entityId === value)
                      ?.label ?? value,
                  ),
              )}
              aria-label={input.label}
              // AV-PHOTO (20 Nov): people show a 22 px avatar (Maya Patel's photo, others initials); the checkbox stays.
              renderItem={
                typeBaseUrl && findEntityType(typeBaseUrl)?.title === "Person"
                  ? (value) => {
                      const name = personName(
                        mockEntities.find((entity) => entity.entityId === value)
                          ?.label ?? String(value),
                      );
                      return (
                        <span className={css({ display: "block", marginY: "[2px]" })}>
                          <MenuRow avatar icon={<PersonAvatar name={name} row />} title={name} tiles="all" />
                        </span>
                      );
                    }
                  : undefined
              }
              items={mockEntities
                .filter(
                  (candidate) =>
                    !typeBaseUrl || candidate.entityTypeBaseUrl === typeBaseUrl,
                )
                .map((candidate) => ({
                  value: candidate.entityId as string,
                  text: personName(candidate.label),
                }))}
              value={constants.map((item) =>
                item.kind === "constant" ? String(item.payload.value) : "",
              )}
              placeholder={
                !input.required
                  ? optionalPlaceholder
                  : typeBaseUrl
                    ? `Choose ${(findEntityType(typeBaseUrl)?.pluralTitle ?? "entities").toLowerCase()}`
                    : "Choose entities"
              }
              onChange={(values) =>
                setItems([
                  ...variables,
                  ...values.map((value): StepInputSource => ({
                    kind: "constant",
                    payload: { kind: "EntityId", value: value as never },
                  })),
                ])
              }
            />
          </div>
          <span
            className={css({
              position: "absolute",
              right: "[30px]",
              display: "flex",
              alignItems: "center",
              zIndex: "[1]",
            })}
          >
            {addButton}
          </span>
        </div>
      ) : null}
      {mode === "entity" ? (
        variables.length > 0 ? (
          <div
            className={css({
              display: "flex",
              flexWrap: "wrap",
              gap: "1",
              alignItems: "center",
            })}
          >
            {variables.map(chip)}
          </div>
        ) : null
      ) : (
        // Spec F7 `input_withAction`: the chips and "+" sit in one bordered sm field, 28 px when it holds one line.
        <div
          ref={anchorRef}
          className={listFieldStyle}
          data-invalid={
            items.some(badEmail) || brokenLabels.length > 0 || undefined
          }
          onClick={(event) => {
            // A click on the field itself (not a chip or "+") opens it for typing.
            if (mode === "email" && event.target === event.currentTarget) {
              startTyping();
            }
          }}
        >
          {/* Every reference wraps inside the field; no "+N" fold (L822). */}
          {items.map(chip)}
          {mode === "email" && (editing || items.length === 0) ? (
            // An email client's To: type, or paste a list; Enter, comma or Tab makes a chip; Backspace takes the last.
            <input
              ref={typeRef}
              className={typeInlineStyle}
              value={typing}
              aria-label={`Type an address for ${input.label}`}
              placeholder={
                items.length === 0
                  ? input.required
                    ? "Type or paste addresses"
                    : optionalPlaceholder
                  : ""
              }
              onFocus={() => setEditing(true)}
              onChange={(event) => setTyping(event.target.value)}
              onPaste={(event) => {
                event.preventDefault();
                addTyped(`${typing} ${event.clipboardData.getData("text")}`);
              }}
              onBlur={() => {
                addTyped();
                setEditing(false);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" ||
                  event.key === "," ||
                  (event.key === "Tab" && typing.trim() !== "")
                ) {
                  event.preventDefault();
                  addTyped();
                } else if (event.key === "Backspace" && typing === "") {
                  setItems(items.slice(0, -1));
                } else if (event.key === "Escape") {
                  setTyping("");
                  typeRef.current?.blur();
                }
              }}
            />
          ) : items.length === 0 ? (
            <span
              className={css({
                paddingX: "2",
                textStyle: "sm",
                color: "neutral.fg.muted",
              })}
            >
              {!input.required
                ? optionalPlaceholder
                : mode === "email"
                  ? "Add addresses"
                  : mode === "file"
                    ? "Add files"
                    : "Add from earlier steps"}
            </span>
          ) : null}
          <span
            className={css({
              display: "flex",
              alignItems: "center",
              flexShrink: "0",
              lineHeight: "[0]",
              marginLeft: "auto",
            })}
          >
            {addButton}
          </span>
        </div>
      )}
      {/* The "Skips this step when missing" line under To is parked (Aakarsh, 3 Nov). */}
      {mode !== "email" &&
      items.length === 1 &&
      items[0]!.kind !== "constant" ? (
        <SourceLine source={items[0]!} />
      ) : null}
      {items.some(badEmail) ? (
        <span className={errorTextStyle}>Not an email address</span>
      ) : null}
      {brokenLabels.map((label) => (
        <span key={label} className={errorTextStyle}>
          {label} no longer exists
        </span>
      ))}
      {mixed ? (
        <Tooltip content="The engine takes one source per input: a list, or one value wrapped as a list. Several sources in one list are kept in the prototype's mock layer.">
          <span className={mutedTextStyle}>Several sources · mock</span>
        </Tooltip>
      ) : null}
      {mode === "file" ? (
        <input
          ref={fileRef}
          type="file"
          hidden
          aria-label={`Upload a file to ${input.label}`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) {
              setItems([
                ...items,
                {
                  kind: "constant",
                  payload: {
                    kind: "EntityId",
                    value: `${uploadedPrefix}${file.name}` as never,
                  },
                },
              ]);
            }
            // Clears the picker, so the same file can be picked again.
            if (fileRef.current) {
              fileRef.current.value = "";
            }
          }}
        />
      ) : null}
      {open ? (
        <SourceMenu
          anchor={anchorRef}
          stepId={step.stepId}
          input={input}
          entry={entry}
          onClose={() => {
            setChanging(null);
            setOpen(false);
          }}
          onPick={(picked) => {
            setItems(
              changing === null
                ? [...items, picked]
                : items.map((item, other) => (other === changing ? picked : item)),
            );
            setChanging(null);
            setOpen(false);
          }}
          onTypeValue={
            mode === "email"
              ? () => {
                  setOpen(false);
                  startTyping();
                }
              : mode === "file"
                ? () => {
                    setOpen(false);
                    fileRef.current?.click();
                  }
                : undefined
          }
          typeValueLabel={
            mode === "email" ? "Type an address" : "Upload a file"
          }
          typeValueIcon={mode === "email" ? "text" : "file"}
          typeValueSource={mode === "file" ? "File upload" : "Manual input"}
          typedGroupLabel={
            mode === "email" ? "People" : mode === "file" ? "Files" : undefined
          }
          typedChoices={typedChoices}
        />
      ) : null}
    </div>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Query builder (Journey 3): UI only, never SQL (ledger, 20 Oct). The rows live in `condition-builder.tsx`.
 * ------------------------------------------------------------------------------------------------------------- */

/** The Entity type menu's width in Figma (J2.13): 268 px, its right edge on the select's. */
const entityTypeMenuStyle = css({
  "&[class]": { width: "[268px]", minWidth: "[268px]", maxWidth: "[268px]" },
});

/**
 * Entity type (Figma J2.13, 2 Nov): one dropdown with a search on top. The types first (Any, then each type with
 * its cube), then "From earlier steps": the flow inputs and earlier outputs that give a type. A picked one reads
 * "Flow inputs › Entity type" (J2.13a).
 */
const EntityTypeField = ({
  step,
  entry,
  draft,
  update,
}: {
  step: DraftActionStep;
  entry: CatalogEntry;
  draft: QueryDraft;
  update: (next: QueryDraft) => void;
}) => {
  const { document, ui, setUi } = useEditor();
  const anchorRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const open =
    ui.openField?.stepId === step.stepId &&
    ui.openField.inputName === "entityType";
  const setOpen = (next: boolean) => {
    setSearch("");
    setUi((current) => ({
      ...current,
      openField: next
        ? { stepId: step.stepId, inputName: "entityType", mode: "menu" }
        : null,
    }));
  };
  const typeInput: InputView = {
    name: "entityType",
    label: "Entity type",
    array: false,
    required: true,
    hasDefault: false,
    kinds: ["VersionedUrl"],
    sources: ["HASH graph @lookup", "Previous step"],
  };
  const selected = findEntityType(draft.entityTypeBaseUrl);
  const source = draft.entityTypeSource;
  const sourceLook = source
    ? describeSource(document, source, step.stepId)
    : null;

  const text = search.trim().toLowerCase();
  const matches = (label: string) =>
    !text || label.toLowerCase().includes(text);
  const pickType = (baseUrl: string | undefined) => {
    update({
      entityTypeBaseUrl: baseUrl,
      entityTypeSource: undefined,
      conditions: baseUrl === draft.entityTypeBaseUrl ? draft.conditions : [],
    });
    setOpen(false);
  };
  const typeItems: MenuItem[] = [
    ...(matches("Any")
      ? [
          {
            id: "type:any",
            text: "Any",
            plain: true,
            selected: !source && !selected,
            selectedStyle: "highlight" as const,
            onClick: () => pickType(undefined),
          },
        ]
      : []),
    // menu-entity-type ETC-PLAIN (1 Dec, for now): the type's name only, no icon; the web (@acme-quality) joins a row
    // only when two listed types share a name.
    ...mockEntityTypes
      .filter((type) => matches(type.title))
      .map((type, _index, listed) => ({
        id: `type:${type.baseUrl}`,
        text: type.title,
        description:
          listed.filter((other) => other.title === type.title).length > 1
            ? /\/(@[^/]+)\//.exec(type.baseUrl)?.[1]
            : undefined,
        plain: true,
        selected: !source && type.baseUrl === draft.entityTypeBaseUrl,
        selectedStyle: "highlight" as const,
        onClick: () => pickType(type.baseUrl),
      })),
  ];
  const earlierItems: TiledItem[] = sourceOptions(
    document,
    step.stepId,
    typeInput,
    entry,
  )
    .filter((option) => matches(option.label) || matches(option.ownerLabel))
    .map((option) => {
      const from =
        option.group === "Flow inputs"
          ? `Flow inputs · ${option.ownerLabel}`
          : option.ownerLabel;
      return {
        id: `earlier:${JSON.stringify(option.source)}`,
        text: option.label,
        description: from,
        glyph: <VariableIcon size={16} />,
        selected: JSON.stringify(option.source) === JSON.stringify(source),
        selectedStyle: "highlight" as const,
        onClick: () => {
          update({ ...draft, entityTypeSource: option.source });
          setOpen(false);
        },
      };
    });
  const items: Array<ItemOrGroup<TiledItem>> = [
    ...(typeItems.length > 0
      ? [{ id: "types", label: "", items: typeItems }]
      : []),
    ...(earlierItems.length > 0
      ? [{ id: "earlier", label: "From earlier steps", items: earlierItems }]
      : []),
    ...(typeItems.length + earlierItems.length === 0
      ? [
          {
            id: "nothing",
            label: "",
            items: [
              {
                id: "nothing",
                text: `Nothing matches “${search}”`,
                disabled: true,
                onClick: () => {},
              },
            ],
          },
        ]
      : []),
  ];

  return (
    <div ref={anchorRef}>
      <button
        type="button"
        className={selectTriggerStyle}
        onClick={() => setOpen(true)}
      >
        <span
          className={css({
            display: "inline-flex",
            alignItems: "center",
            gap: "1.5",
          })}
        >
          {!sourceLook && selected ? <Icon name={entityIcon} size="xs" /> : null}
          {source && sourceLook ? (
            <RefField source={source} stepId={step.stepId} />
          ) : null}
          {sourceLook
            ? null
            : // J2.2: the type defaults to Any.
              (selected?.title ?? "Any")}
        </span>
        <Icon name="chevronDown" size="sm" />
      </button>
      {open ? (
        <OpenMenu
          anchor={anchorRef}
          position="bottom-end"
          label="Choose Entity type"
          className={cx(entityTypeMenuStyle, iconRowsStyle)}
          onClose={() => setOpen(false)}
          header={
            <SearchHeader
              value={search}
              onChange={setSearch}
              placeholder="Search values"
            />
          }
          items={tileMenu(items)}
        />
      ) : null}
    </div>
  );
};

/**
 * Find entities' query, or If / Filter list's condition. The Query block is stacked (key above, builder below), as
 * in Journey 3.
 */
export const QueryField = ({
  step,
  input,
  entry,
  mode,
  typeHint,
  allowVariables,
}: FieldProps & {
  mode: "query" | "condition";
  typeHint?: string;
  /** False for a trigger's condition, which has nothing earlier to refer to. */
  allowVariables?: boolean;
}) => {
  const { document, setDocument } = useEditor();
  const key = fieldKey(step.stepId, input.name);
  const draft: QueryDraft = document.queries[key] ?? { conditions: [] };
  const typeBaseUrl = mode === "query" ? draft.entityTypeBaseUrl : typeHint;
  const entityType = findEntityType(typeBaseUrl);

  const update = (next: QueryDraft) =>
    setDocument((current) => ({
      ...current,
      queries: { ...current.queries, [key]: next },
    }));

  const properties: {
    baseUrl: string;
    title: string;
    property?: MockPropertyType;
  }[] = entityType
    ? entityType.properties.map((property) => ({
        baseUrl: property.baseUrl,
        title: property.title,
        property,
      }))
    : mode === "condition"
      ? [{ baseUrl: VALUE_SUBJECT, title: "Value" }]
      : [];

  return (
    <>
      {mode === "query" ? (
        <PropertyRow
          label="Entity type"
          icon={entityIcon === "cube" ? <Box size={16} strokeWidth={1.25} /> : <Asterisk size={16} strokeWidth={1.25} />}
          hover="Entity type · the kind of entity to find. At least one of Webs, Entity type or Query."
        >
          <EntityTypeField
            step={step}
            entry={entry}
            draft={draft}
            update={update}
          />
        </PropertyRow>
      ) : null}
      {showEngineNotes &&
      mode === "query" &&
      !draft.entityTypeBaseUrl &&
      !draft.entityTypeSource &&
      draft.conditions.length === 0 ? (
        <span className={css({ gridColumn: "1 / -1" })}>
          <span className={mutedTextStyle}>
            Set at least one of Webs, Entity type or Query.
          </span>
        </span>
      ) : null}
      {/* A wide control: its label above, across both columns. */}
      <div
        className={css({
          gridColumn: "1 / -1",
          display: "flex",
          flexDirection: "column",
          gap: "2",
        })}
      >
        {/* No header over a filter (Find entities, If): its rows start with Where (T23, 22:35). */}
        {/* No header over a filter (Find entities, If): its rows start with Where (T23, 22:35). */}
        {mode === "query" || mode === "condition" ? null : (
          <span className={keyStyle}>{input.label}</span>
        )}
        <ConditionBuilder
          step={step}
          input={input}
          entry={entry}
          draft={draft}
          properties={properties}
          forGraph={mode === "query"}
          update={update}
          allowVariables={allowVariables}
          startWithRow={mode === "condition"}
        />
      </div>
    </>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Read entity's property (#10051): a property of the entity's type, which also declares the output's kind.
 * ------------------------------------------------------------------------------------------------------------- */

export const PropertyField = ({ step, input }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const typeBaseUrl = entityTypeOf(document, step.inputs.entityId, step.stepId);
  const entityType = findEntityType(typeBaseUrl);
  const source = step.inputs[input.name];
  const current =
    source?.kind === "constant"
      ? (source.payload.value as { propertyTypeBaseUrl?: string } | null)
          ?.propertyTypeBaseUrl
      : undefined;

  // The menu is headed by the entity type; each row is the property's type icon and name (decided 11 Nov ~16:30).
  const groups = (entityType ? [entityType] : mockEntityTypes).map((type) => ({
    id: type.baseUrl,
    label: type.title,
    // Read entity reads plain values; links are followed with another step.
    items: type.properties
      .filter((property) => !("linksTo" in property && property.linksTo))
      .map((property) => ({ value: property.baseUrl, text: property.title })),
  }));
  const typeOfProperty = (baseUrl: string) =>
    mockEntityTypes.find((type) =>
      type.properties.some((property) => property.baseUrl === baseUrl),
    );

  return (
    <Select<string>
      size="sm"
      searchable
      items={groups}
      value={current ?? null}
      placeholder={input.required ? "Choose a property" : optionalPlaceholder}
      renderItem={(value) => {
        const property = findPropertyType(value);
        return property ? <PropertyName property={property} /> : value;
      }}
      renderSelectedItem={(value) => {
        const property = findPropertyType(value);
        return property ? (
          <PropertyPath
            typeTitle={typeOfProperty(value)?.title ?? ""}
            property={property}
          />
        ) : (
          value
        );
      }}
      onChange={(value) => {
        const property = findPropertyType(value ?? undefined);
        setDocument((currentDocument) =>
          setInputSource(
            currentDocument,
            step.stepId,
            input.name,
            property
              ? {
                  kind: "constant",
                  payload: {
                    kind: "EntityProperty" as never,
                    value: {
                      kind: "entityProperty",
                      propertyTypeBaseUrl: property.baseUrl,
                      payloadKind: property.payloadKind,
                    },
                  },
                }
              : null,
          ),
        );
      }}
    />
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * Update / Create entity: one row per property changed (#10060). Values may come from earlier steps, but the PR
 * takes the patches as one constant, so a referenced value has no engine shape yet.
 * ------------------------------------------------------------------------------------------------------------- */

/** One property's new value: typed, or picked from earlier steps through the same source menu. */
const PatchValue = ({
  step,
  input,
  source,
  onChange,
  onRemove,
  entityTypeBaseUrl,
}: {
  step: DraftActionStep;
  input: InputView;
  source: StepInputSource | null;
  onChange: (source: StepInputSource | null) => void;
  /** property-values-rows BESIDE-KEBAB: the row's clear × removes the property itself. */
  onRemove: () => void;
  /** A link property picks entities of the type it links to. */
  entityTypeBaseUrl?: string;
}) => {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const kind = input.kinds?.[0] ?? "Text";
  const entry = getCatalogEntry(step.actionDefinitionId)!;
  const value = source?.kind === "constant" ? source.payload.value : undefined;
  const select = typedSelect(input.options, kind, value, entityTypeBaseUrl);
  return (
    <div
      ref={anchorRef}
      className={css({ display: "flex", flexDirection: "column", gap: "1" })}
    >
      {source && source.kind !== "constant" ? (
        <>
          <ClearWrap label={input.label ?? input.name} onClear={onRemove}>
            <TokenChip
              source={source}
              stepId={step.stepId}
              onClick={() => setOpen(true)}
            />
          </ClearWrap>
          <SourceLine source={source} />
        </>
      ) : select ? (
        <TypedSelectTrigger
          label={input.label}
          select={select}
          onClick={() => setOpen(true)}
          onClear={onRemove}
          open={open}
        />
      ) : (
        <ClearWrap label={input.label ?? input.name} onClear={onRemove}>
        <TypedValue
          kind={kind}
          label={input.label}
          value={value}
          onChange={(nextValue) =>
            onChange(
              nextValue === "" || nextValue === null || nextValue === undefined
                ? null
                : {
                    kind: "constant",
                    payload: { kind: kind as never, value: nextValue },
                  },
            )
          }
        />
        </ClearWrap>
      )}
      {open ? (
        <SourceMenu
          anchor={anchorRef}
          stepId={step.stepId}
          input={input}
          entry={entry}
          onClose={() => setOpen(false)}
          onPick={(picked) => {
            onChange(picked);
            setOpen(false);
          }}
          typedChoices={select?.choices}
          typedPlain={Boolean(select)}
          typedFirst={Boolean(select)}
        />
      ) : null}
    </div>
  );
};

export const PatchField = ({ step, input }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const patches = document.patches[step.stepId] ?? [];
  const typeBaseUrl =
    step.actionDefinitionId === "createEntity"
      ? mockEntityTypes.find(
          (type) =>
            step.inputs.entityTypeId?.kind === "constant" &&
            type.entityTypeId === step.inputs.entityTypeId.payload.value,
        )?.baseUrl
      : entityTypeOf(document, step.inputs.entityId, step.stepId);
  const entityType = findEntityType(typeBaseUrl);
  const available = (entityType ? [entityType] : mockEntityTypes).flatMap(
    (type) => type.properties.map((property) => ({ type, property })),
  );

  const setPatches = (next: typeof patches) =>
    setDocument((current) => ({
      ...current,
      patches: { ...current.patches, [step.stepId]: next },
    }));

  const nextId = Math.max(0, ...patches.map((patch) => patch.id)) + 1;

  const set = new Set(patches.map((patch) => patch.propertyBaseUrl));
  const remove = (id: number) =>
    setPatches(patches.filter((other) => other.id !== id));

  // property-values-rows BESIDE-KEBAB (1 Dec): each set property is its own row, its name in the label column like
  // Entity; the value's clear × removes it; + Add property under the rows lists only the type's unset properties.
  return (
    <>
      {patches.map((patch) => {
        const property = findPropertyType(patch.propertyBaseUrl);
        const title = property?.title ?? "Property";
        const patchInput: InputView = {
          name: `${input.name}:${patch.id}`,
          label: title,
          array: false,
          required: true,
          hasDefault: false,
          kinds: [property?.payloadKind ?? "Text"],
          options: property?.options?.map((option) => ({
            value: option,
            text: option,
          })),
        };
        return (
          <PropertyRow key={patch.id} label={title}>
            <PatchValue
              step={step}
              input={patchInput}
              entityTypeBaseUrl={property?.linksTo}
              source={patch.source}
              onRemove={() => remove(patch.id)}
              onChange={(source) =>
                setPatches(
                  patches.map((other) =>
                    other.id === patch.id ? { ...other, source } : other,
                  ),
                )
              }
            />
          </PropertyRow>
        );
      })}
      <span aria-hidden />
      <div>
        <Menu
          className={iconRowsStyle}
          items={tileMenu(available
            .filter(({ property }) => !set.has(property.baseUrl))
            .map(({ type, property }) => ({
              id: property.baseUrl,
              text: entityType
                ? property.title
                : `${type.title} › ${property.title}`,
              // menu-type-placement PILL-RIGHT: the type is a pill at the row's right edge.
              end: (
                <TypePill>
                  {property.dataTypes && property.dataTypes.length > 1
                    ? `${property.dataTypes[0]} +${property.dataTypes.length - 1}`
                    : (property.dataTypes?.[0] ?? kindLabel(property.payloadKind, false))}
                </TypePill>
              ),
              plain: true,
              onClick: () =>
                setPatches([
                  ...patches,
                  { id: nextId, propertyBaseUrl: property.baseUrl, source: null },
                ]),
            })))}
          trigger={
            <Button
              size="sm"
              variant="ghost"
              iconName="plus"
              className={css({
                "&[class]": { color: "neutral.fg.muted", fontWeight: "normal" },
              })}
            >
              Add property
            </Button>
          }
        />
      </div>
    </>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * The list steps after Filter list: Find in list, Order by, Take first, Aggregate. Their List is For each's List block
 * (the source step's tile and own line); Order by and Aggregate pick a field of the list's items.
 * ------------------------------------------------------------------------------------------------------------- */

/** A list step's List: the source step's tile over its own line, as For each's List field. */
export const ListBlockField = ({ step, input, entry }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const anchorRef = useRef<HTMLDivElement>(null);
  const { open, setOpen } = useFieldMenu(step.stepId, input.name);
  const source = step.inputs[input.name];
  const listStep =
    source?.kind === "step-output"
      ? findStep(document, source.stepId)?.step
      : undefined;
  const deleted = source?.kind === "step-output" && !listStep;
  const kind =
    listStep === undefined
      ? ""
      : listStep.kind === "for-each"
        ? "Flow control"
        : ownLine(document, listStep) === stepTitle(listStep)
          ? (outputType(document, listStep) ?? stepTitle(listStep))
          : stepTitle(listStep);
  const plural =
    findEntityType(
      entityTypeOf(document, source, step.stepId),
    )?.pluralTitle.toLowerCase() ?? "items";
  return (
    <div ref={anchorRef}>
      <ListSourceBlock
        look={source ? refLook(document, source, step.stepId) : null}
        count={lastRunCount(source)}
        kind={kind}
        plural={plural}
        deletedLabel={
          deleted && source?.kind === "step-output"
            ? (document.removedLabels?.[source.stepId] ?? source.stepId)
            : undefined
        }
        onClick={() => setOpen(true)}
      />
      {open ? (
        <SourceMenu
          anchor={anchorRef}
          stepId={step.stepId}
          input={input}
          entry={entry}
          listsOnly
          position="bottom-start"
          onClose={() => setOpen(false)}
          onPick={(picked) => {
            setDocument((current) =>
              setInputSource(current, step.stepId, input.name, picked),
            );
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
};

type ItemFieldKind = "Text" | "Number" | "Boolean" | "Date";

/**
 * The fields of a list's items a step can sort or total by: the item type's properties of those kinds, or the item
 * itself ("Value") for a list that is not of entities. None until a list is chosen.
 */
const itemFieldChoices = (
  document: EditorDocument,
  step: DraftActionStep,
  kinds: readonly ItemFieldKind[],
): { value: string; text: string; payloadKind: ItemFieldKind }[] => {
  const items = step.inputs.items;
  if (!items) {
    return [];
  }
  const entityType = findEntityType(entityTypeOf(document, items, step.stepId));
  if (entityType) {
    return entityType.properties.flatMap((property) =>
      (kinds as readonly string[]).includes(property.payloadKind)
        ? [
            {
              value: property.baseUrl as string,
              text: property.title,
              payloadKind: property.payloadKind as ItemFieldKind,
            },
          ]
        : [],
    );
  }
  const itemKind = getSourceShape(document, items, step.stepId)?.payloadKind;
  return itemKind && (kinds as readonly string[]).includes(itemKind)
    ? [{ value: VALUE_SUBJECT, text: "Value", payloadKind: itemKind as ItemFieldKind }]
    : [];
};

type ItemSubject =
  | { kind: "input"; payloadKind: ItemFieldKind }
  | {
      kind: "entityProperty";
      propertyTypeBaseUrl: string;
      payloadKind: ItemFieldKind;
    };

const subjectOf = (choice: {
  value: string;
  payloadKind: ItemFieldKind;
}): ItemSubject =>
  choice.value === VALUE_SUBJECT
    ? { kind: "input", payloadKind: choice.payloadKind }
    : {
        kind: "entityProperty",
        propertyTypeBaseUrl: choice.value,
        payloadKind: choice.payloadKind,
      };

const subjectValue = (subject: ItemSubject | undefined) =>
  subject
    ? subject.kind === "entityProperty"
      ? subject.propertyTypeBaseUrl
      : VALUE_SUBJECT
    : null;

/** Sort directions by field type: text reads A–Z, dates oldest first (the runs table's words), the rest ascending. */
const directionTexts = (kind: ItemFieldKind | undefined): [string, string] =>
  kind === "Text"
    ? ["A–Z", "Z–A"]
    : kind === "Date"
      ? ["Oldest first", "Newest first"]
      : ["Ascending", "Descending"];

const fieldPlaceholder = "Choose a field";

const setConstant = (
  document: EditorDocument,
  step: DraftActionStep,
  inputName: string,
  kind: "SortKey" | "Aggregation",
  value: unknown,
) =>
  setInputSource(document, step.stepId, inputName, {
    kind: "constant",
    payload: { kind, value } as never,
  });

/** Order by's Sort by: the field to sort the items by, and the direction, side by side. */
export const SortByField = ({ step, input }: FieldProps) => {
  const { document, setDocument } = useEditor();
  const source = step.inputs[input.name];
  const current =
    source?.kind === "constant"
      ? (source.payload.value as unknown as {
          subject?: ItemSubject;
          direction?: "ascending" | "descending";
        })
      : undefined;
  const choices = itemFieldChoices(document, step, [
    "Text",
    "Number",
    "Boolean",
    "Date",
  ]);
  const chosen = subjectValue(current?.subject);
  const kind = choices.find((choice) => choice.value === chosen)?.payloadKind;
  const direction = current?.direction ?? "ascending";
  const [ascending, descending] = directionTexts(kind);
  const save = (subject: ItemSubject | undefined, next: typeof direction) =>
    setDocument((doc) =>
      setConstant(doc, step, input.name, "SortKey", { subject, direction: next }),
    );
  return (
    <div className={css({ display: "flex", gap: "1", alignItems: "center" })}>
      <div className={css({ flex: "1", minWidth: "[0]" })}>
        <Select
          size="sm"
          aria-label="Sort by field"
          items={choices.map((choice) => ({
            value: choice.value,
            text: choice.text,
          }))}
          value={chosen}
          placeholder={fieldPlaceholder}
          disabled={choices.length === 0}
          onChange={(value) => {
            const choice = choices.find((candidate) => candidate.value === value);
            if (choice) {
              save(subjectOf(choice), direction);
            }
          }}
        />
      </div>
      <div className={css({ flexShrink: 0, width: "[122px]" })}>
        <Select
          size="sm"
          aria-label="Sort direction"
          items={[
            { value: "ascending", text: ascending },
            { value: "descending", text: descending },
          ]}
          value={direction}
          onChange={(value) => {
            if (value === "ascending" || value === "descending") {
              save(current?.subject, value);
            }
          }}
        />
      </div>
    </div>
  );
};

const calculations = [
  { value: "count", text: "Count" },
  { value: "sum", text: "Sum" },
  { value: "average", text: "Average" },
  { value: "min", text: "Minimum" },
  { value: "max", text: "Maximum" },
];

/** Aggregate's two rows: Calculate, and Of (the Number field it reads from each item), which Count has no use for. */
export const AggregateRows = ({
  step,
  input,
  invalid,
}: {
  step: DraftActionStep;
  input: InputView;
  invalid?: boolean;
}) => {
  const { document, setDocument } = useEditor();
  const source = step.inputs[input.name];
  const current =
    source?.kind === "constant"
      ? (source.payload.value as unknown as {
          operation?: string;
          subject?: ItemSubject;
        })
      : undefined;
  const operation = current?.operation ?? null;
  const choices = itemFieldChoices(document, step, ["Number"]);
  const save = (next: { operation: string; subject?: ItemSubject }) =>
    setDocument((doc) => setConstant(doc, step, input.name, "Aggregation", next));
  return (
    <>
      <PropertyRow
        label="Calculate"
        hover="What to work out from the list · required"
        required
        invalid={invalid}
      >
        <Select
          size="sm"
          aria-label="Calculate"
          items={calculations}
          value={operation}
          placeholder="Choose"
          onChange={(value) => {
            if (value) {
              save(
                value === "count"
                  ? { operation: value }
                  : { operation: value, subject: current?.subject },
              );
            }
          }}
        />
      </PropertyRow>
      {operation === "count" ? null : (
        <PropertyRow
          label="Of"
          hover="The number to read from each item; items without one are ignored · required"
          required
        >
          <Select
            size="sm"
            aria-label="Of"
            items={choices.map((choice) => ({
              value: choice.value,
              text: choice.text,
            }))}
            value={subjectValue(current?.subject)}
            placeholder={fieldPlaceholder}
            disabled={choices.length === 0}
            onChange={(value) => {
              const choice = choices.find((candidate) => candidate.value === value);
              if (choice) {
                save({
                  operation: operation ?? "sum",
                  subject: subjectOf(choice),
                });
              }
            }}
          />
        </PropertyRow>
      )}
    </>
  );
};

export const kindHover = (input: InputView, kinds: readonly string[]) =>
  `${kindLabel(kinds[0], input.array)}${
    kinds.length > 1
      ? ` (or ${kinds
          .slice(1)
          .map((kind) => kindLabel(kind))
          .join(", ")})`
      : ""
  }${input.required && !input.hasDefault ? " · required" : ""}`;

/** A field's hover: what it is for first, then any rule, then its type. */
export const inputHover = (input: InputView, kinds: readonly string[]) =>
  [input.description, input.rule, kindHover(input, kinds)]
    .filter(Boolean)
    .join(" · ");

export const isFreeText = (input: InputView) =>
  !input.array &&
  !input.references &&
  input.kinds?.length === 1 &&
  input.kinds[0] === "Text" &&
  [
    "instructions",
    "context",
    "displayName",
    "query",
    "body",
    "subject",
    "prompt",
    "question",
    "userGoal",
    "relevantEntitiesPrompt",
    "reportSpecification",
    "description",
  ].includes(input.name);

/**
 * How the panel sizes an input (PR 10550): the action definition's `size` when it has one, else free text is long and
 * every other kind short. Medium is only ever set on a definition.
 */
export const inputSizeOf = (input: InputView): InputSize =>
  input.size ?? (isFreeText(input) ? "long" : "short");

export { getSourceShape };
