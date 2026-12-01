/**
 * A value that comes from another step (t2, decided 12 Nov, inbox conv-source-field-text): the source step's hue tile,
 * then `Step › Output`, the same as a Used in row. In a narrow field the step name is cut first; the output never is.
 * Chips in text and the To list carry the step icon in grey, then the same `Step › Output`. In a run the value comes
 * first, with the tile and the path under it, muted. Type icons stay out (parked 11 Nov).
 */
import { entityIcon } from "./kind-icon";
import { Icon, type IconName } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { getCatalogEntry, humanize, stepOutputs } from "./catalog";
import {
  type EditorDocument,
  findStep,
  itemName,
  itemPropertyOf,
} from "./document";
import { ownLine } from "./own-line";
import { useEditor } from "./editor-context";
import { treeTileColor } from "./status-colors";

import type { StepInputSource } from "./engine";

export type RefLook = { icon: IconName; step: string; output: string };

/** The step a reference comes from (its icon and name) and the output it reads, by their real names. */
export const refLook = (
  document: EditorDocument,
  source: StepInputSource,
  stepId?: string,
): RefLook | null => {
  if (source.kind === "flow-input") {
    const input = document.inputs.find(
      (candidate) => candidate.name === source.inputName,
    );
    return {
      icon: "play",
      // Start's name, as the Steps list and Start's card show it (J2.13a: "Flow inputs › Entity type").
      step: document.startDescription || "Flow inputs",
      output: input?.label ?? humanize(source.inputName),
    };
  }
  if (source.kind === "step-output") {
    const step = findStep(document, source.stepId)?.step;
    if (!step) {
      return { icon: entityIcon, step: document.removedLabels?.[source.stepId] ?? source.stepId, output: humanize(source.outputName) };
    }
    const entry =
      step.kind === "action" ? getCatalogEntry(step.actionDefinitionId) : undefined;
    const output = (step.kind === "action" ? stepOutputs(step) : []).find(
      (candidate) => candidate.name === source.outputName,
    );
    return {
      icon: (step.kind === "for-each" ? "rotate" : (entry?.icon ?? entityIcon)) as IconName,
      step: ownLine(document, step),
      output: output?.label ?? humanize(source.outputName),
    };
  }
  if (source.kind === "item") {
    const parentId = stepId ? findStep(document, stepId)?.parentId : undefined;
    const loop = parentId ? findStep(document, parentId)?.step : undefined;
    const property = itemPropertyOf(source);
    const name =
      loop?.kind === "for-each" ? itemName(document, loop.stepId) : "item";
    return {
      icon: "rotate",
      step: loop ? ownLine(document, loop) : "For each",
      output: property ? (property.via ? `${property.via} › ${property.title}` : property.title) : name,
    };
  }
  return null;
};

/** The whole path as text, for hovers and labels. */
export const refText = (look: RefLook) => `${look.step} › ${look.output}`;

/**
 * The sizes a step tile is drawn at, with the icon and corner each takes: 14 on the Add tab and in Used in lines, 16 for
 * Used in stacks, 20 on one-line rows and the Steps list, 24 on canvas cards, 28 on a review header, 32 on two-line
 * menu rows, 40 on the panel header.
 */
export const stepTileSizes = {
  14: { icon: 10, radius: 3 },
  16: { icon: 10, radius: 4 },
  20: { icon: 12, radius: 4 },
  22: { icon: 12, radius: 5.5 },
  24: { icon: 14, radius: 4 },
  28: { icon: 16, radius: 6 },
  32: { icon: 18, radius: 6 },
  40: { icon: 20, radius: 8 },
} as const;

export type StepTileSize = keyof typeof stepTileSizes;

const stepTileStyle = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
  width: "[var(--tile-size)]",
  height: "[var(--tile-size)]",
  borderRadius: "[var(--tile-radius)]",
  "&[class] svg": {
    width: "[var(--tile-icon) !important]",
    minWidth: "[var(--tile-icon) !important]",
    height: "[var(--tile-icon) !important]",
    "--icon-size": "[var(--tile-icon)]",
  },
});

type StepTileProps = {
  /** A DS icon name, or a glyph element; none draws the bare tile. */
  icon?: IconName | React.ReactElement;
  size?: StepTileSize;
  /** The fill and icon colour; the step's group hue without it. */
  tint?: React.CSSProperties;
  /** Where a place draws the icon or corner other than `stepTileSizes` gives. */
  iconSize?: number;
  radius?: number;
  className?: string;
  style?: React.CSSProperties;
} & { [attribute in `data-${string}`]?: string | boolean };

/** The one step tile: the hue fill and the icon in its hue at one of `stepTileSizes`, in every place a step shows. */
export const StepTile = ({
  icon,
  size = 20,
  tint,
  iconSize,
  radius,
  className,
  style,
  ...attributes
}: StepTileProps) => {
  const spec = stepTileSizes[size];
  return (
    <span
      {...attributes}
      className={cx(stepTileStyle, className)}
      style={{
        "--tile-size": `${size}px`,
        "--tile-radius": `${radius ?? spec.radius}px`,
        "--tile-icon": `${iconSize ?? spec.icon}px`,
        ...(tint ?? (typeof icon === "string" ? treeTileColor(icon) : undefined)),
        ...style,
      } as React.CSSProperties}
      aria-hidden
    >
      {typeof icon === "string" ? <Icon name={icon} size="sm" /> : icon}
    </span>
  );
};

const pathStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
  whiteSpace: "nowrap",
  "& [data-ref-step]": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    minWidth: "[24px]",
    flex: "[0 1 auto]",
  },
  "& [data-ref-sep]": {
    color: "neutral.fg.muted",
    paddingX: "1.5",
    flexShrink: 0,
  },
  "& [data-ref-output]": { flexShrink: 0 },
  "&[data-muted]": { color: "neutral.fg.muted" },
});

const textStyle = css({ display: "flex", alignItems: "center", minWidth: "[0]" });

/** The tile and `Step › Output`: inside a field (heading colour) or under a run's value (muted). */
export const RefPath = ({
  look,
  muted = false,
}: {
  look: RefLook;
  muted?: boolean;
}) => (
  <span className={pathStyle} data-muted={muted || undefined}>
    <StepTile icon={look.icon} />
    <span className={textStyle}>
      <span data-ref-step>{look.step}</span>
      <span data-ref-sep>›</span>
      <span data-ref-output>{look.output}</span>
    </span>
  </span>
);

const tileOutputStyle = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "1.5",
  minWidth: "[0]",
  whiteSpace: "nowrap",
  "& [data-ref-output]": { overflow: "hidden", textOverflow: "ellipsis", minWidth: "[0]" },
});

/** The tile and the output name only, for a narrow slot such as a condition's value (condition-value-ref 3p). */
export const RefTileOutput = ({ look }: { look: RefLook }) => (
  <span className={tileOutputStyle} data-ref-tile-output>
    <StepTile icon={look.icon} />
    <span data-ref-output>{look.output}</span>
  </span>
);

const chipTextStyle = css({
  display: "inline-flex",
  alignItems: "center",
  maxWidth: "[100%]",
  minWidth: "[0]",
  verticalAlign: "top",
  "& [data-ref-step]": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    minWidth: "[24px]",
    flex: "[0 1 auto]",
  },
  "& [data-ref-sep]": { color: "neutral.fg.muted", paddingX: "1", flexShrink: 0 },
  "& [data-ref-output]": { flexShrink: 0 },
});

/** A chip's text: `Step › Output`, the step name cut first. The chip carries the step icon in grey. */
export const RefChipText = ({ look }: { look: RefLook }) => (
  <span className={chipTextStyle}>
    <span data-ref-step>{look.step}</span>
    <span data-ref-sep>›</span>
    <span data-ref-output>{look.output}</span>
  </span>
);

const runValueStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  minWidth: "[0]",
  textStyle: "sm",
  "& > [data-value]": { color: "neutral.fg.heading", overflowWrap: "anywhere" },
});

/** In a run: the value first, then the tile and `Step › Output` under it, muted. */
export const RunRefValue = ({
  value,
  source,
  stepId,
}: {
  value: React.ReactNode;
  source: StepInputSource;
  stepId: string;
}) => {
  const { document } = useEditor();
  const look = refLook(document, source, stepId);
  return (
    <span className={runValueStyle}>
      <span data-value>{value}</span>
      {look ? <RefPath look={look} muted /> : null}
    </span>
  );
};
