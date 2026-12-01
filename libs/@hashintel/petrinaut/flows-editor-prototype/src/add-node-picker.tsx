import { useState } from "react";

import { type ItemOrGroup } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import {
  type CatalogEntry,
  catalog,
  getCatalogEntry,
  isOffered,
  groupEntries,
  stepGroups,
} from "./catalog";
import { freeSpotRightOf, plusLanding } from "./canvas";
import {
  START_ID,
  addStep,
  type EditorDocument,
  findStep,
  flattenSteps,
  setInputSource,
  stepLabel,
  stepTitle,
  updateStep,
} from "./document";
import { showDebug, useEditor } from "./editor-context";
import { noLoneHeadings, type TiledItem, tileMenu, iconRowsStyle } from "./menu-rows";
import { OpenMenu } from "./open-menu";
import {
  type Fit,
  PickerFitCard,
  PickerRowCard,
  clampRowsStyle,
  pickerHoverOld,
  pickerRowTake,
} from "./picker-row";
import { PlusOpenFrame, plusOpenTake } from "./plus-open";
import { getSourceShape, sourceOptions } from "./shapes";
import { SearchHeader } from "./source-menu";
import { groupSwatch, tileColor, treeTileColor } from "./status-colors";
import {
  FloatingStepPicker,
  stepLine,
  GroupRowTint,
  groupHue,
  pickerColour,
  pickerTake,
} from "./step-picker";
import { OriginMark } from "./ui";

/** `?steptooltip=old`: no hover tooltip on the Add step rows, as before ledger L18 was built. URL only, never remembered. */
const oldStepTooltip =
  new URLSearchParams(globalThis.location.search).get("steptooltip") === "old";

const stepTooltipStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.5",
});

const stepTooltipFlowStyle = css({ opacity: "[0.72]" });

/**
 * A step's hover tooltip in the Add step menu (ledger L18, 2 Nov call, Dora): what it does, then its inputs → its
 * outputs, by their real names.
 */
const stepTooltip = (entry: CatalogEntry) => (
  <span className={stepTooltipStyle}>
    <span>{entry.description}</span>
    <span className={stepTooltipFlowStyle}>
      Inputs: {entry.inputs.map((input) => input.label).join(", ") || "none"}
      <br />
      Outputs: {entry.outputs.map((output) => output.label).join(", ") || "none"}
    </span>
  </span>
);

/** How far Insert step here moves the steps after it: a card and the gap between cards (J1.1: 200 + 96). */
const insertShift = 296;

/** J0.10: the first step added from Start's + offers these three before Recent and Browse all. */
const recommendedFirstSteps = ["queryEntities", "requestReview", "sendEmail"];

/** Where a step comes from, when it is not on main: the mock or open-PR mark as the item's suffix. */
const originSuffix = (entry: CatalogEntry) =>
  !showDebug ? undefined : entry.origin.kind === "open-pr" ? (
    <OriginMark
      label={`#${entry.origin.pr}`}
      hover={`Defined in open PR #${entry.origin.pr}, not on main yet`}
    />
  ) : entry.origin.kind === "mock" ? (
    <OriginMark label="mock" hover={entry.origin.why} />
  ) : undefined;

/**
 * "Use in a step" (Attio's Select next block, 4 Nov): the step added after `fromId`, in the free spot to its right,
 * with the output in its first input that takes it, a required one first. `null` when no input of the step takes it.
 */
const feedStep = (
  document: EditorDocument,
  entry: CatalogEntry,
  fromId: string,
  outputName: string,
  collapsed: string[] = [],
): { document: EditorDocument; stepId: string } | null => {
  const from = findStep(document, fromId)?.step;
  const fromEntry =
    from?.kind === "action" ? getCatalogEntry(from.actionDefinitionId) : null;
  const port = fromEntry?.ports?.[0]?.outputName ?? "next";
  const output = { kind: "step-output" as const, stepId: fromId, outputName };
  const { document: added, stepId } = addStep(document, entry.id, {
    after: { stepId: fromId, port },
    position: freeSpotRightOf(document, fromId, collapsed),
  });
  if (entry.id === "forEach") {
    // A For each runs over a list: it takes the output only when the output is one.
    return getSourceShape(document, output, fromId)?.array
      ? {
          document: updateStep(added, stepId, (step) =>
            step.kind === "for-each" ? { ...step, over: output } : step,
          ),
          stepId,
        }
      : null;
  }
  const fits = entry.inputs.flatMap((input) =>
    sourceOptions(added, stepId, input, entry)
      .filter(
        ({ source }) =>
          source.kind === "step-output" &&
          source.stepId === fromId &&
          source.outputName === outputName,
      )
      .slice(0, 1)
      .map(({ source }) => ({ input, source })),
  );
  const chosen = fits.find(({ input }) => input.required) ?? fits[0];
  return chosen
    ? {
        document: setInputSource(
          added,
          stepId,
          chosen.input.name,
          chosen.source,
        ),
        stepId,
      }
    : null;
};

/** The Figma picker's width, on the DS Menu: 240 px, or 288 px for a menu with step rows (3 Nov). */
const pickerWidthStyle = css({
  width: "[240px]",
  "&:has([data-menu-row=two])": { width: "[288px]" },
  // A group's chevron sits at the right edge, as in Figma.
  "& [role=menuitem] > svg:last-child": { marginLeft: "auto" },
  // add-step-picker-tiles TWO-LINE-BIG-COMPACT-C (30 Nov): the picker's one-line Browse all tiles keep 22 px but take
  // 6 px corners and a 14 px icon, bigger than other menus' one-line tiles.
  "& [data-step-one]": { borderRadius: "[6px !important]" },
  "& [data-step-one] svg": {
    "--icon-size": "14px",
    width: "[14px !important]",
    height: "[14px !important]",
  },
});

/** `?pickercolour=2`: a Browse all group's name with its swatch 8 px after it. */
const groupRowStyle = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "2",
  "& svg": { width: "[14px]", height: "[14px]" },
});

/** `?pickercolour=2`: the hue a group's steps take, as a 6 px swatch after its name. */
const swatchStyle = css({
  width: "[6px]",
  height: "[6px]",
  borderRadius: "full",
  flexShrink: 0,
});

/** A submenu of steps: 288 px (Figma J0.6). */
const stepSubmenuStyle = css({ width: "[288px]" });

/**
 * An anchor found when the menu reads it, after mount: a picker opened with the screen has no port in the DOM yet.
 */
const anchorAtPoint = (point: { x: number; y: number }) =>
  ({
    current: {
      getBoundingClientRect: () => new DOMRect(point.x, point.y, 1, 1),
      closest: () => null,
    },
  }) as unknown as React.RefObject<Element | null>;

const anchorBySelector = (selector: string) =>
  Object.defineProperty({}, "current", {
    get: () => globalThis.document.querySelector<HTMLElement>(selector),
  }) as React.RefObject<HTMLElement | null>;

export const AddNodePicker = ({
  toolbarAnchor,
}: {
  toolbarAnchor: React.RefObject<HTMLElement | null>;
}) => {
  const { document, setDocument, ui, setUi } = useEditor();
  const [search, setSearch] = useState("");
  const picker = ui.picker;
  if (!picker) {
    return null;
  }

  const anchor =
    picker.anchor === "toolbar"
      ? toolbarAnchor
      : picker.anchor === "panel"
        ? anchorBySelector("[data-panel-add]")
        : picker.anchor === "drop" && picker.drop
        ? anchorAtPoint(picker.drop.client)
        : anchorBySelector(
            picker.anchor === "output" && picker.after && picker.feed
              ? `[data-output-use="${picker.after.stepId}:${picker.feed.outputName}"]`
              : picker.anchor === "port" && picker.after
                ? `[data-port-add="${picker.after.stepId}:${picker.after.port}"]`
                : `[data-group-add="${picker.parentId ?? ""}"]`,
          );

  const close = () => {
    setSearch("");
    setUi((current) => ({ ...current, picker: null }));
  };

  const remember = (entryId: string) =>
    [entryId, ...ui.recent.filter((id) => id !== entryId)].slice(0, 4);

  const feed =
    picker.anchor === "output" && picker.after && picker.feed
      ? { fromId: picker.after.stepId, ...picker.feed }
      : null;

  const pick = (entry: CatalogEntry) => {
    if (feed) {
      const fed = feedStep(
        document,
        entry,
        feed.fromId,
        feed.outputName,
        ui.collapsed,
      );
      if (fed) {
        setDocument(() => fed.document);
        setUi((current) => ({
          ...current,
          picker: null,
          openField: null,
          selectedId: fed.stepId,
          selectedIds: [fed.stepId],
          enterId: fed.stepId,
          recent: remember(entry.id),
        }));
      }
      setSearch("");
      return;
    }
    const selected = ui.selectedId;
    const selectedStep = selected ? findStep(document, selected) : undefined;
    // From the toolbar: after the selected step, or after the end of the main line when nothing is selected.
    const danglingEnd = [...document.steps]
      .reverse()
      .map((step) => step.stepId)
      .concat(START_ID)
      .find((id) => !document.wires.some((wire) => wire.source === id));
    const after =
      picker.after ??
      (picker.anchor !== "toolbar" && picker.anchor !== "panel"
        ? undefined
        : selected && selectedStep?.step.kind !== "for-each"
          ? { stepId: selected, port: "next" }
          : selected === START_ID
            ? { stepId: START_ID, port: "next" }
            : !selected && danglingEnd
              ? { stepId: danglingEnd, port: "next" }
              : undefined);
    const rightmost = Math.max(
      0,
      ...[START_ID, ...document.steps.map((step) => step.stepId)].map(
        (id) => document.positions[id]?.x ?? 0,
      ),
    );
    const parentId = picker.parentId;
    const insideCount = parentId
      ? ((
          findStep(document, parentId)?.step as
            { steps?: unknown[] } | undefined
        )?.steps?.length ?? 0)
      : 0;
    const { document: next, stepId } = addStep(document, entry.id, {
      after,
      parentId: parentId ?? undefined,
      position:
        // `?plusopen=c`: where its ghost stood.
        plusOpenTake === "c" &&
        !pickerTake() &&
        picker.anchor === "port" &&
        picker.after
          ? plusLanding(document, picker.after, ui.collapsed)
          : parentId && !after
          ? { x: 32 + insideCount * 300, y: 72 }
          : picker.drop &&
              !findStep(document, picker.after?.stepId ?? "")?.parentId
            ? picker.drop.flow
            : after
              ? undefined
              : {
                  x: rightmost + 320,
                  y: document.positions[START_ID]?.y ?? 220,
                },
    });
    // Insert step here (J1.20): the connection now runs through the new step.
    const inserted = picker.insertInto
      ? document.wires.find((wire) => wire.id === picker.insertInto)
      : undefined;
    // The new step takes the target's place; the target and everything right of it moves one column on.
    const targetAt = inserted ? next.positions[inserted.target] : undefined;
    const shifted =
      inserted && targetAt
        ? Object.fromEntries(
            Object.entries(next.positions).map(([id, at]) =>
              id === stepId
                ? [id, targetAt]
                : at.x >= targetAt.x - 1 && !findStep(next, id)?.parentId
                  ? [id, { ...at, x: at.x + insertShift }]
                  : [id, at],
            ),
          )
        : next.positions;
    setDocument(() =>
      inserted
        ? {
            ...next,
            positions: shifted,
            wires: [
              ...next.wires.filter((wire) => wire.id !== inserted.id),
              {
                id: `${stepId}:next->${inserted.target}`,
                source: stepId,
                sourcePort: "next",
                target: inserted.target,
              },
            ],
          }
        : next,
    );
    setUi((current) => ({
      ...current,
      picker: null,
      selectedId: stepId,
      selectedIds: [stepId],
      enterId: stepId,
      recent: [
        entry.id,
        ...current.recent.filter((id) => id !== entry.id),
      ].slice(0, 4),
    }));
    setSearch("");
  };

  const colour = pickerColour();
  const query = search.trim().toLowerCase();
  const recent = ui.recent.flatMap((id) =>
    catalog.filter((entry) => entry.id === id),
  );
  const inGroup =
    !!picker.parentId ||
    (picker.after && findStep(document, picker.after.stepId)?.parentId);
  // The engine runs no for-each inside another ("nestedForEach"), so the picker leaves it out there.
  const available = catalog.filter(
    (entry) => isOffered(entry) && !(inGroup && entry.id === "forEach"),
  );
  const matches = available.filter(
    (entry) =>
      entry.title.toLowerCase().includes(query) ||
      entry.category.toLowerCase().includes(query),
  );

  /* DS Menu items: a step, and a Browse all group that opens its steps as a DS submenu. */
  const entryItem = (
    entry: CatalogEntry,
    key: string,
    side?: string,
  ): TiledItem => ({
    id: `${key}:${entry.id}`,
    text: entry.title,
    // `?pickerrow=card`: the name only; the card beside the menu says the rest.
    description: pickerRowTake === "card" ? undefined : stepLine(entry),
    icon: entry.icon,
    suffix: originSuffix(entry) ?? side,
    tooltip:
      oldStepTooltip || pickerRowTake || !pickerHoverOld
        ? undefined
        : stepTooltip(entry),
    // `?pickercolour=` only: 1 and 2 tint the tile and its icon (T1), 3 tints the icon on the grey tile.
    tint:
      colour === 1 || colour === 2
        ? tileColor(entry.icon)
        : colour === 3
          ? { color: tileColor(entry.icon).color }
          : undefined,
    onClick: () => pick(entry),
  });
  const browseAll: TiledItem[] = stepGroups.map((group) => {
    const groupSteps = groupEntries(group, available);
    return {
      id: `group:${group.name}`,
      // A one-line row: the group's icon in the 24 px tile on the menu's 16 px left edge (ledger 11 Nov ~19:20,
      // 12 Nov). `?pickercolour=` (P-a by default) gives the icon its steps' hue; 2 adds a small swatch after the name.
      icon: group.icon,
      ...(colour === null
        ? { text: group.name }
        : {
            // Coloured tiles and icons everywhere (ledger L455): the group's tile takes its steps' hue fill and icon.
            tint:
              colour === 1 || colour === 2
                ? tileColor(groupSteps[0]?.icon ?? group.icon)
                : groupHue(group),
            text:
              colour === 2 ? (
                <span className={groupRowStyle} data-group-row={group.name}>
                  {group.name}
                  <span
                    className={swatchStyle}
                    style={{ backgroundColor: groupSwatch(group.name) }}
                  />
                </span>
              ) : (
                group.name
              ),
          }),
      menuClassName: cx(stepSubmenuStyle, iconRowsStyle),
      subItems:
        groupSteps.length > 0
          ? groupSteps.map((entry) => entryItem(entry, "browse"))
          : [
              {
                id: `group:${group.name}:none`,
                text: "No steps yet",
                disabled: true,
                onClick: () => undefined,
              },
            ],
    };
  });
  // From an output: only the steps that can take it, one line each and grouped flat by kind, as Attio's step list is.
  const feedItem = (entry: CatalogEntry, key: string): TiledItem => ({
    ...entryItem(entry, key),
    description: undefined,
  });
  // From an output: only the steps that can take it, grouped flat by kind as Attio's step list is.
  const usable = feed
    ? available.filter(
        (entry) =>
          feedStep(document, entry, feed.fromId, feed.outputName) !== null,
      )
    : [];
  const ungrouped = usable.filter(
    (entry) => !stepGroups.some((group) => group.ids.includes(entry.id)),
  );
  const feedItems: Array<ItemOrGroup<TiledItem>> = !feed
    ? []
    : usable.length === 0
      ? [
          {
            id: "none",
            label: "",
            items: [
              {
                id: "none:row",
                text: `No step takes ${feed.label} yet`,
                disabled: true,
                onClick: () => undefined,
              },
            ],
          },
        ]
      : query
        ? [
            {
              id: "results",
              label: "",
              items:
                usable.filter((entry) => matches.includes(entry)).length === 0
                  ? [
                      {
                        id: "nothing",
                        text: `No step matches “${search}”`,
                        disabled: true,
                        onClick: () => undefined,
                      },
                    ]
                  : usable
                      .filter((entry) => matches.includes(entry))
                      .map((entry) => feedItem(entry, "result")),
            },
          ]
        : [
            ...stepGroups.map((group) => ({
              id: `feed:${group.name}`,
              label: group.name,
              items: groupEntries(group, usable).map((entry) =>
                feedItem(entry, "feed"),
              ),
            })),
            {
              id: "feed:other",
              label: "Other",
              items: ungrouped.map((entry) => feedItem(entry, "feed")),
            },
          ].filter((group) => group.items.length > 0);

  const items: Array<ItemOrGroup<TiledItem>> = noLoneHeadings(feed
    ? feedItems
    : query
      ? [
          {
            id: "results",
            label: "",
            items:
              matches.length === 0
                ? [
                    {
                      id: "nothing",
                      text: `No step matches “${search}”`,
                      disabled: true,
                      onClick: () => undefined,
                    },
                  ]
                : matches.map((entry) => entryItem(entry, "result")),
          },
        ]
      : [
          ...(picker.anchor === "port" && document.steps.length === 0
            ? [
                {
                  id: "recommended",
                  label: "Recommended",
                  items: recommendedFirstSteps.flatMap((id) =>
                    available
                      .filter((entry) => entry.id === id)
                      .map((entry) => entryItem(entry, "recommended")),
                  ),
                },
              ]
            : []),
          ...(recent.length > 0
            ? [
                {
                  id: "recent",
                  label: "Recent",
                  items: recent.map((entry) => entryItem(entry, "recent")),
                },
              ]
            : []),
          { id: "browse", label: "Browse all", items: browseAll },
        ]);

  // `?picker=1..4` only: one picker for the canvas, the Add tab and "Use in a step".
  const take = pickerTake();
  if (take) {
    const afterId = picker.after?.stepId;
    const afterStep = afterId ? findStep(document, afterId)?.step : undefined;
    const selectedStep =
      (picker.anchor === "toolbar" || picker.anchor === "panel") &&
      ui.selectedId
        ? findStep(document, ui.selectedId)?.step
        : undefined;
    const parentStep = picker.parentId
      ? findStep(document, picker.parentId)?.step
      : undefined;
    const context = feed
      ? `Steps that can take ${feed.label}`
      : afterId === START_ID
        ? "After Start"
        : afterStep
          ? `After ${stepTitle(afterStep)}`
          : parentStep
            ? `Inside ${stepTitle(parentStep)}`
            : selectedStep
              ? `After ${stepTitle(selectedStep)}`
              : "At the end of the flow";
    const recommended = recommendedFirstSteps.flatMap((id) =>
      available.filter((entry) => entry.id === id),
    );
    // Suggested: the steps that can take the previous step's first output.
    const fromId = afterId ?? (selectedStep ? ui.selectedId : null);
    const fromStep = fromId ? findStep(document, fromId)?.step : undefined;
    const fromOutput =
      fromStep?.kind === "action"
        ? getCatalogEntry(fromStep.actionDefinitionId)?.outputs[0]
        : undefined;
    const fromOutputSuggestions =
      fromId && fromOutput
        ? available
            .filter(
              (entry) =>
                feedStep(document, entry, fromId, fromOutput.name) !== null,
            )
            .slice(0, 4)
        : [];
    return (
      <>
        <GroupRowTint />
        <FloatingStepPicker
          take={take}
          anchor={anchor}
          above={picker.anchor === "toolbar"}
          title={feed ? `Use ${feed.label} in a step` : "Add a step"}
          context={context}
          entries={feed ? usable : available}
          recent={feed ? [] : recent}
          suggested={
            feed
              ? undefined
              : picker.anchor === "port" && document.steps.length === 0
                ? recommended
                : fromOutputSuggestions
          }
          allLabel={feed ? `Steps that take ${feed.label}` : undefined}
          onPick={pick}
          onClose={close}
        />
      </>
    );
  }

  const header = (
    <SearchHeader
      value={search}
      onChange={setSearch}
      placeholder="Search"
      focusOnOpen
    />
  );

  const menuClassName = cx(
    pickerWidthStyle,
    iconRowsStyle,
    pickerRowTake === "clamp" && clampRowsStyle,
  );
  // H2 (hover-fit, 13 Nov): what comes before the hovered step here, and where its list can go. MOCK copy: the lines
  // are from the hover-fit mock and are to be discussed before they are final.
  const anchorId = picker.after?.stepId ?? picker.parentId ?? null;
  const anchorStep = anchorId ? findStep(document, anchorId)?.step : undefined;
  const fitOf = (entry: CatalogEntry): Fit | null => {
    const before =
      anchorId === START_ID
        ? {
            icon: "play" as const,
            tile: {
              background: "var(--colors-neutral-bg-solid-surface-active)",
              color: "var(--colors-neutral-fg-muted)",
            },
            name: "Start",
            line:
              document.inputs.length === 0
                ? `No flow inputs yet${entry.id === "queryEntities" ? ", so you set the type and conditions here" : ""}`
                : `Flow inputs: ${document.inputs.map((input) => input.label).join(", ")}`,
          }
        : anchorStep
          ? (() => {
              const anchorEntry =
                anchorStep.kind === "action"
                  ? getCatalogEntry(anchorStep.actionDefinitionId)
                  : undefined;
              const icon = anchorStep.kind === "for-each" ? "rotate" : (anchorEntry?.icon ?? "cube");
              return {
                icon,
                tile: treeTileColor(icon),
                name: stepLabel(anchorStep),
                line: anchorEntry
                  ? `Outputs: ${anchorEntry.outputs.map((output) => output.label).join(", ") || "none"}`
                  : "Runs its steps once per item",
              };
            })()
          : undefined;
    const givesList = entry.outputs.some((output) => output.array);
    const entities = entry.id === "queryEntities";
    const next = givesList
      ? (["forEach", "filterList"] as const)
          .filter((id) => !(inGroup && id === "forEach"))
          .flatMap((id) => {
            const target = catalog.find((candidate) => candidate.id === id);
            return target
              ? [
                  {
                    icon: target.icon,
                    tile: treeTileColor(target.icon),
                    name: target.title,
                    line:
                      id === "forEach" && entities
                        ? "Run steps for every entity it finds"
                        : (stepLine(target) ?? ""),
                  },
                ]
              : [];
          })
      : [];
    return before || next.length > 0
      ? { before, next, nextLabel: "Its list can go to" }
      : null;
  };

  // `?pickerrow=clamp|card`: the highlighted row's card beside the menu (picker-row.tsx).
  const rowCard =
    pickerRowTake === "clamp" || pickerRowTake === "card" ? (
      <PickerRowCard ports={pickerRowTake === "card"} />
    ) : pickerHoverOld || oldStepTooltip ? null : (
      <PickerFitCard fitOf={fitOf} />
    );

  // `?plusopen=a|b|c` (c by default): the picker from a port's + opens tied to the + (plus-open.tsx).
  if (plusOpenTake && picker.anchor === "port" && picker.after) {
    const { stepId, port } = picker.after;
    return (
      <>
        <GroupRowTint />
        {rowCard}
        <PlusOpenFrame
          stepId={stepId}
          port={port}
          menuHeight={document.steps.length === 0 ? 500 : 340}
          menu={(plusAnchor, position) => (
            <OpenMenu
              anchor={plusAnchor}
              label="Add node"
              position={position}
              className={menuClassName}
              onClose={close}
              header={header}
              items={tileMenu(items, "step", true)}
            />
          )}
        />
      </>
    );
  }

  return (
    <>
      <GroupRowTint />
      {rowCard}
      <OpenMenu
        anchor={anchor}
        label={feed ? `Use ${feed.label} in a step` : "Add node"}
        position={
          picker.anchor === "toolbar"
            ? "top"
            : feed
              ? "bottom-end"
              : "bottom-start"
        }
        // From the panel: under the row's action, its right edge on the panel's.
        alignToPanel={!!feed}
        // From a port it opens beside the + when there is room (J0.10), else below it (J1.4).
        besideWhenFits={picker.anchor === "port"}
        className={menuClassName}
        keepInCanvasWidth={
          picker.anchor === "toolbar" || feed
            ? undefined
            : query || recent.length > 0 || document.steps.length === 0
              ? 288
              : 240
        }
        onClose={close}
        header={header}
        items={tileMenu(items, "step", true)}
      />
    </>
  );
};

export const stepCount = (document: EditorDocument) =>
  flattenSteps(document.steps).length;
