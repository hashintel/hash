/**
 * Versions and publish (V0–V7, Figma 1185:88322, Isaac's storyboard 12). The draft carries the next number and saves
 * as you edit, with no "Draft saved" text (Aakarsh, 4 Nov); what it should say is open, ?draftsaved=dora|dei|steady.
 * Publish makes the draft live and moves this web's triggers to it. Picking a past version opens it read-only (V6).
 */
import { useEffect, useRef, useState } from "react";

import {
  Button,
  Checkbox,
  Dialog,
  Icon,
  Menu,
  TextInput,
  Tooltip,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { selectedLabelStyle } from "./menu-rows";
import { RunIdsIn, runLabel } from "./run-id";
import { publishFlow, setVersionNotes } from "./app-store";
import { navigate, routePath, setQuery, useLocation } from "./router";
import { ConfirmDialog } from "./confirm-dialog";
import { statusColor } from "./status-colors";
import { triggerNoneTake } from "./trigger-flags";
import { NoTriggerWarning } from "./trigger-none";
import { Badge } from "./ds-parts/tabs";
import { InlineBanner } from "./ds-parts/inline-banner";
import { SaveStatusIndicator } from "./ds-parts/save-status-indicator";
import { Toast } from "./ds-parts/toast";

import type { FlowVersion } from "./seed-flows";

/**
 * How a version number is written, open (Aakarsh, 4 Nov: why "v1" and not "V1"?; inbox `picks/version-label-case`):
 * ?versionlabel=lower|upper|word, from the URL only. lower is "v6", Petrinaut's form ("v2") and the default;
 * upper is "V6"; word is "Version 6".
 */
export type VersionLabelCase = "lower" | "upper" | "word";

export const useVersionLabelCase = (): VersionLabelCase => {
  const value = useLocation().query.get("versionlabel")?.toLowerCase();
  return value === "upper" || value === "word" ? value : "lower";
};

export const versionName = (n: number, labelCase: VersionLabelCase = "lower") =>
  labelCase === "word" ? `Version ${n}` : `${labelCase === "upper" ? "V" : "v"}${n}`;

export const versionLabel = (
  version: FlowVersion,
  labelCase: VersionLabelCase = "lower",
) => ({
  number: versionName(version.current, labelCase),
  state: version.state === "draft" ? ("Draft" as const) : ("Live" as const),
});

export const VersionLabel = ({
  number,
  state,
}: {
  number: string;
  state?: "Draft" | "Live" | "Read-only";
}) => (
  <span
    className={css({
      display: "inline-flex",
      alignItems: "center",
      gap: "1.5",
      whiteSpace: "nowrap",
    })}
  >
    {number}
    {state ? <Badge>{state}</Badge> : null}
  </span>
);

/** A two-line row is 44 px (SYS-TILE-32): a 20 px title and a 16 px line, 2 px apart, 3 px of padding above and below. */
const menuRowStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[2px]",
  minWidth: "[0]",
});

const menuTitleStyle = css({
  lineHeight: "[20px]",
  display: "inline-flex",
  alignItems: "center",
  gap: "1.5",
  color: "neutral.fg.heading",
});

const menuMetaStyle = css({
  textStyle: "xs",
  lineHeight: "[16px]",
  color: "neutral.fg.muted",
  whiteSpace: "nowrap",
});

/** V3: the draft (current), then every published version newest first; the menu scrolls when the list is long. */
export const VersionMenu = ({
  version,
  viewing,
  trigger,
}: {
  version: FlowVersion;
  /** The past version open read-only (V6), if any. */
  viewing: number | null;
  trigger: React.ReactElement;
}) => {
  const labelCase = useVersionLabelCase();
  const draft =
    version.state === "draft"
      ? [
          {
            id: `v${version.current}`,
            text: (
              <span className={menuRowStyle}>
                <span className={cx(menuTitleStyle, viewing === null && selectedLabelStyle)}>
                  <VersionLabel {...versionLabel(version, labelCase)} />
                </span>
                <span className={menuMetaStyle}>
                  Edited {version.editedAt ?? "just now"}, not published
                </span>
              </span>
            ),
            selected: viewing === null,
            selectedStyle: "highlight" as const,
            onClick: () => setQuery("version", null),
          },
        ]
      : [];
  const published = version.published.map((entry, index) => {
    const live = index === 0;
    const current = version.state === "live" && live;
    const selected = current ? viewing === null : viewing === entry.n;
    return {
      id: `v${entry.n}`,
      text: (
        <span className={menuRowStyle}>
          <span className={cx(menuTitleStyle, selected && selectedLabelStyle)}>
            <VersionLabel
              number={entry.name && entry.name !== `v${entry.n}`
                ? `${versionName(entry.n, labelCase)} · ${entry.name}`
                : versionName(entry.n, labelCase)}
              state={live ? "Live" : undefined}
            />
          </span>
          <span className={menuMetaStyle}>
            Published {entry.at}, {entry.by}
          </span>
        </span>
      ),
      selected,
      selectedStyle: "highlight" as const,
      onClick: () => setQuery("version", current ? null : String(entry.n)),
    };
  });
  return (
    <Menu
      position="bottom-start"
      className={css({ width: "[300px]", maxHeight: "[420px]" })}
      items={[{ id: "versions", label: "", items: [...draft, ...published] }]}
      trigger={trigger}
    />
  );
};

const quietButtonStyle = css({
  "&[class]": { color: "neutral.fg.muted", fontWeight: "medium" },
});

/** The version menu button beside the title. */
export const VersionButton = ({
  version,
  viewing,
}: {
  version: FlowVersion;
  viewing: number | null;
}) => {
  const labelCase = useVersionLabelCase();
  return (
  <VersionMenu
    version={version}
    viewing={viewing}
    trigger={
      <Button
        size="sm"
        variant="ghost"
        tone="neutral"
        iconName="chevronDown"
        iconPosition="right"
        className={quietButtonStyle}
        data-version-menu
      >
        <VersionLabel
          {...(viewing === null
            ? versionLabel(version, labelCase)
            : { number: versionName(viewing, labelCase), state: "Read-only" as const })}
        />
      </Button>
    }
  />
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * What the bar says about saving (inbox `picks/draft-saved`, decided 5 Nov: Steady). A failed save is the same in every
 * take: "Couldn't save your changes" and Retry, until it saves (?savefail makes every save fail). The takes differ only
 * in what a good save shows; ?draftsaved=dora|dei, from the URL only, keeps the others for comparison:
 * - Steady (default): a muted "Saved" that reads "Saving…" while it saves.
 * - Dora: nothing.
 * - Dei: "Draft saved" flashes after each save, then fades.
 *
 * Retry as a subtler icon (Aakarsh, 5 Nov): he picked 1, so it is the default; ?retryicon=2..3 shows the others.
 * 1. A faint 28 px ghost icon button, tooltip "Retry".
 * 2. The icon inline, right after the error text.
 * 3. The icon button, with a muted "Retry" that shows only on hover.
 *
 * The error text's red, open: ?errortext=s85 draws it in the status marks' red (`--flows-failed-mark`, s85) instead of
 * today's stronger failed-text red. URL only.
 * ------------------------------------------------------------------------------------------------------------- */

/** Retry 2: the icon in the text's flow and colour, no chrome, as part of the message. */
const inlineRetryStyle = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "[0]",
  border: "none",
  background: "[transparent]",
  // The bar's control size (28 px, 8 px corners) with no visible box, so the icon still sits in the line.
  height: "[28px]",
  borderRadius: "lg",
  fontWeight: "medium",
  color: "[inherit]",
  cursor: "pointer",
  textStyle: "sm",
  _hover: { color: "neutral.fg.heading" },
});

/** Retry 1 and 3: a ghost button at the bar's control size (28 px), faint until hovered. */
const iconRetryStyle = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "1",
  height: "[28px]",
  minWidth: "[28px]",
  justifyContent: "center",
  paddingX: "1.5",
  border: "none",
  borderRadius: "lg",
  background: "[transparent]",
  color: "neutral.fg.subtle",
  cursor: "pointer",
  textStyle: "sm",
  fontWeight: "medium",
  _hover: {
    backgroundColor: "neutral.bg.surface.hover",
    color: "neutral.fg.heading",
  },
  "& [data-retry-label]": { display: "none", color: "neutral.fg.muted" },
  "&:hover [data-retry-label]": { display: "inline" },
});

const RetryControl = ({ onRetry }: { onRetry: () => void }) => {
  const take = useLocation().query.get("retryicon") ?? "1";
  if (take === "1") {
    return (
      <Tooltip content="Retry">
        <button
          type="button"
          className={iconRetryStyle}
          aria-label="Retry"
          data-retry-icon="1"
          onClick={onRetry}
        >
          <Icon name="rotate" size="sm" />
        </button>
      </Tooltip>
    );
  }
  if (take === "2") {
    return (
      <Tooltip content="Retry">
        <button
          type="button"
          className={inlineRetryStyle}
          aria-label="Retry"
          data-retry-icon="2"
          onClick={onRetry}
        >
          <Icon name="rotate" size="sm" />
        </button>
      </Tooltip>
    );
  }
  if (take === "3") {
    return (
      <button
        type="button"
        className={iconRetryStyle}
        aria-label="Retry"
        data-retry-icon="3"
        onClick={onRetry}
      >
        <Icon name="rotate" size="sm" />
        <span data-retry-label>Retry</span>
      </button>
    );
  }
  return (
    <Button size="sm" variant="ghost" tone="neutral" onClick={onRetry}>
      Retry
    </Button>
  );
};

/** MOCK: how long a save takes. */
const savingMs = 600;
/** How long Dei's "Draft saved" stays before it fades. */
const flashMs = 1400;

type SavePhase = "idle" | "saving" | "saved" | "failed";

export const DraftSaveNote = ({ document }: { document: unknown }) => {
  const { query } = useLocation();
  const take = query.get("draftsaved")?.toLowerCase() ?? "steady";
  const failing = query.has("savefail");
  const [seen, setSeen] = useState(document);
  const [phase, setPhase] = useState<SavePhase>("idle");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  if (document !== seen) {
    setSeen(document);
    setPhase("saving");
  }
  useEffect(() => {
    if (phase !== "saving") {
      return;
    }
    const timer = setTimeout(() => {
      setPhase(failing ? "failed" : "saved");
      if (!failing) {
        setSavedAt(Date.now());
        setFlash(true);
      }
    }, savingMs);
    return () => clearTimeout(timer);
  }, [phase, failing]);
  useEffect(() => {
    if (savedAt === null) {
      return;
    }
    const timer = setTimeout(() => setFlash(false), flashMs);
    return () => clearTimeout(timer);
  }, [savedAt]);
  // edit-clash (Figma J4.4g, J4.4h): the bar's red mark while a clash or a refused save keeps the draft unsaved.
  const clash = clashOf(query);
  if (clash) {
    return (
      <SaveStatusIndicator
        status="error"
        errorText={clash === "draft" ? "Not saved" : undefined}
        data-draft-save="error"
        data-edit-clash={clash}
        // MOCK: nothing to retry against; the banner under the bar says what to do.
        retry={<RetryControl onRetry={() => undefined} />}
      />
    );
  }
  if (take !== "dora" && take !== "dei" && take !== "steady") {
    return null;
  }
  if (phase === "failed") {
    return (
      <SaveStatusIndicator
        status="error"
        errorColor={
          query.get("errortext") === "s85"
            ? "var(--flows-failed-mark)"
            : undefined
        }
        data-draft-save="error"
        retry={
          <RetryControl
            // MOCK: a retry saves.
            onRetry={() => {
              setPhase("saved");
              setSavedAt(Date.now());
              setFlash(true);
            }}
          />
        }
      />
    );
  }
  if (take === "steady") {
    return (
      <SaveStatusIndicator
        status={phase === "saving" ? "saving" : "saved"}
        data-draft-save={phase}
      />
    );
  }
  if (take === "dei") {
    const shown = phase === "saved" && flash;
    return (
      <SaveStatusIndicator
        status="saved"
        savedText="Draft saved"
        // In at once, out over 600 ms.
        style={{ opacity: shown ? 1 : 0, transition: shown ? "none" : undefined }}
        data-draft-save={shown ? "saved" : "idle"}
      />
    );
  }
  return null;
};

/* ----------------------------------------------------------------------------------------------------------------
 * Publish: the button, the V4 dialog and the V7 toast
 * ------------------------------------------------------------------------------------------------------------- */

const noteStyle = css({ textStyle: "sm", color: "neutral.fg.muted" });

const fieldStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1.5",
  textStyle: "sm",
  fontWeight: "medium",
  color: "neutral.fg.heading",
});

const hintStyle = css({
  textStyle: "xs",
  color: "neutral.fg.muted",
  marginLeft: "6",
});

const PublishDialog = ({
  version,
  liveRun,
  onClose,
  onPublish,
}: {
  version: FlowVersion;
  /** A run in progress, which finishes on the version it started on. */
  liveRun: number | null;
  onClose: () => void;
  onPublish: (name: string, notes: string) => void;
}) => {
  const next = version.current;
  const live = version.published[0]?.n;
  const labelCase = useVersionLabelCase();
  const [name, setName] = useState(`v${next}`);
  const [notes, setNotes] = useState("");
  const [moveTriggers, setMoveTriggers] = useState(true);
  return (
    <Dialog size="md" onClose={onClose} aria-label={`Publish v${next}`}>
      <Dialog.Header title={`Publish v${next}`} iconName="info" />
      <Dialog.Body>
        <div
          className={css({
            display: "flex",
            flexDirection: "column",
            gap: "4",
          })}
        >
          <span className={noteStyle}>
            Your draft becomes {versionName(next, labelCase)} and goes live. Runs that start after
            this use {versionName(next, labelCase)}.
          </span>
          {/* `?publishname=off`: number-only versions, no name field (open on inbox audit-triggers-version). */}
          {new URLSearchParams(globalThis.location.search).get("publishname") === "off" ? null : (
            // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the DS input is inside
            <label className={fieldStyle}>
              Name (optional)
              <TextInput
                value={name}
                onChange={setName}
                size="sm"
                placeholder={`v${next}`}
              />
            </label>
          )}
          {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the DS input is inside */}
          <label className={fieldStyle}>
            Notes (optional)
            <TextInput
              value={notes}
              onChange={setNotes}
              size="sm"
              placeholder="What changed"
            />
          </label>
          {live === undefined ? null : (
            <div
              className={css({
                display: "flex",
                flexDirection: "column",
                gap: "1",
              })}
            >
              <Checkbox
                value={moveTriggers}
                onChange={setMoveTriggers}
                label={`Move 2 triggers in this web to ${versionName(next, labelCase)}`}
              />
              <span className={hintStyle}>
                Every month on the 1st · When a supplier is updated. Untick to
                keep them on {versionName(live ?? 0, labelCase)}.
              </span>
            </div>
          )}
          <span className={noteStyle}>
            {liveRun === null
              ? "Runs in progress finish on the version they started on."
              : (
                <RunIdsIn
                  text={`${runLabel({ id: liveRun })} is in progress and will finish on v${live ?? next}.`}
                />
              )}
          </span>
        </div>
      </Dialog.Body>
      <Dialog.Footer
        actions={
          <>
            <Button size="sm" variant="subtle" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              data-publish-confirm
              onClick={() => onPublish(name.trim(), notes.trim())}
            >
              Publish {versionName(next, labelCase)}
            </Button>
          </>
        }
      />
    </Dialog>
  );
};

/** Add notes on the publish toast: the notes of the version just published, saved on that version. */
const NotesDialog = ({
  n,
  initial,
  onClose,
  onSave,
}: {
  n: number;
  initial: string;
  onClose: () => void;
  onSave: (notes: string) => void;
}) => {
  const [notes, setNotes] = useState(initial);
  return (
    <Dialog size="md" onClose={onClose} aria-label={`Notes for v${n}`}>
      <Dialog.Header title={`Notes for v${n}`} iconName="info" />
      <Dialog.Body>
        {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the DS input is inside */}
        <label className={fieldStyle}>
          Notes (optional)
          <TextInput
            value={notes}
            onChange={setNotes}
            size="sm"
            placeholder="What changed"
          />
        </label>
      </Dialog.Body>
      <Dialog.Footer
        actions={
          <>
            <Button size="sm" variant="subtle" tone="neutral" onClick={onClose}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              data-notes-save
              onClick={() => onSave(notes.trim())}
            >
              Save notes
            </Button>
          </>
        }
      />
    </Dialog>
  );
};

/** The Publish button's box, so the dot can sit on its corner without changing its size or place. */
const dotAnchorStyle = css({ position: "relative", display: "inline-flex" });

/** Something to fix (PUB-DOT, provisional): 6 px red with a 1.5 px ring in the top bar's colour, centred on the top-right corner. */
const fixDotStyle = css({
  position: "absolute",
  top: "[-4.5px]",
  right: "[-4.5px]",
  width: "[9px]",
  height: "[9px]",
  boxSizing: "border-box",
  borderWidth: "[1.5px]",
  borderStyle: "solid",
  borderColor: "neutral.bgSolid.min.hover",
  borderRadius: "full",
  pointerEvents: "none",
  zIndex: "[1]",
});

/** Something to fix (PUB-GREY-DOT): the DS disabled colours (button.recipe.ts), but still pressable, so it opens the list. */
const greyPublishStyle = css({
  "&[class], &[class]:hover, &[class]:active": {
    color: "neutral.s20",
    "--button-bg": "{colors.neutral.s80}",
    "--button-border-color": "{colors.neutral.s80}",
  },
});

/**
 * Publish, per state: V0 and V2 enabled; V1 and V7 off (nothing new to publish); V5 off with the reason; V6 (a past
 * version open) off.
 */
export const PublishButton = ({
  flowId,
  version,
  problems,
  viewing,
  liveRun,
  toFixCount = 0,
  onFix,
}: {
  flowId: string | undefined;
  version: FlowVersion;
  /** Steps that keep the draft from running (V5). */
  problems: number;
  /** Steps with something to fix: Publish stays on and opens their list instead of publishing. */
  toFixCount?: number;
  onFix?: () => void;
  viewing: number | null;
  liveRun: number | null;
}) => {
  const [open, setOpen] = useState(false);
  const [warning, setWarning] = useState(false);
  const publishRef = useRef<HTMLButtonElement>(null);
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null);
  const [notesFor, setNotesFor] = useState<number | null>(null);
  const draft = version.state === "draft";
  const opensFixList = draft && toFixCount > 0 && viewing === null && onFix !== undefined;
  const disabled = !draft || (problems > 0 && !opensFixList) || viewing !== null;
  const tooltip =
    viewing !== null
      ? `Viewing v${viewing}. Go back to the draft to publish.`
      : !draft
        ? `v${version.current} is live. Edit the flow to start the next draft.`
        : opensFixList
          ? undefined
          : problems > 0
          ? `Can't publish v${version.current} until the flow can run · ${problems} ${problems === 1 ? "step needs" : "steps need"} inputs`
          : version.published.length === 0
            ? `No trigger can use this flow until v${version.current} is published`
            : `Publish v${version.current} and move this web's triggers to it`;
  return (
    <>
      <span className={dotAnchorStyle}>
      <Button
        size="sm"
        variant="solid"
        tone="neutral"
        disabled={disabled}
        tooltip={tooltip}
        className={opensFixList ? greyPublishStyle : undefined}
        data-publish
        aria-description={toFixCount > 0 ? `${toFixCount} to fix` : undefined}
        ref={publishRef}
        // ?triggernone=2: nothing can start the flow, so Publish asks first.
        onClick={() =>
          opensFixList
            ? onFix()
            : triggerNoneTake === 2
              ? setWarning(true)
              : setOpen(true)
        }
      >
        Publish
      </Button>
      {toFixCount > 0 ? (
        <span
          className={fixDotStyle}
          style={{ backgroundColor: statusColor.failed }}
          aria-hidden="true"
          data-publish-dot
        />
      ) : null}
      </span>
      {warning ? (
        <NoTriggerWarning
          triggerRef={publishRef}
          onClose={() => setWarning(false)}
          onPublish={() => {
            setWarning(false);
            setOpen(true);
          }}
        />
      ) : null}
      {open ? (
        <PublishDialog
          version={version}
          liveRun={liveRun}
          onClose={() => setOpen(false)}
          onPublish={(name, notes) => {
            if (flowId) {
              publishFlow(
                flowId,
                name === `v${version.current}` ? undefined : name,
                notes || undefined,
              );
            }
            setOpen(false);
            setToast({
              text: `Published v${version.current}`,
              n: version.current,
            });
          }}
        />
      ) : null}
      {toast ? (
        <Toast
          text={toast.text}
          action="Add notes"
          onAction={() => setNotesFor(toast.n)}
          onDone={() => setToast(null)}
        />
      ) : null}
      {notesFor !== null && flowId ? (
        <NotesDialog
          n={notesFor}
          initial={
            version.published.find((entry) => entry.n === notesFor)?.notes ??
            ""
          }
          onClose={() => setNotesFor(null)}
          onSave={(notes) => {
            setVersionNotes(flowId, notesFor, notes);
            setNotesFor(null);
          }}
        />
      ) : null}
    </>
  );
};

/* ----------------------------------------------------------------------------------------------------------------
 * V6: a past version, read-only
 * ------------------------------------------------------------------------------------------------------------- */

const bannerStyle = css({
  position: "absolute",
  top: "4",
  left: "4",
  right: "4",
  zIndex: "[5]",
  // The banner's fill is see-through; a white base under it keeps the canvas (its minimap) from showing behind.
  isolation: "isolate",
  "&::before": {
    content: '""',
    position: "absolute",
    inset: "0",
    zIndex: "[-1]",
    borderRadius: "[inherit]",
    backgroundColor: "neutral.bgSolid.min",
  },
});

/* ----------------------------------------------------------------------------------------------------------------
 * edit-clash (Figma J4.4g `2400:75196`, J4.4h `2400:75714`): `?clash=draft` is someone else's change landing while you
 * edit (your draft kept, unsaved); `?clash=refused` is a save the server refused, with its reason. Both show the red
 * mark in the bar and one banner across the top of the canvas.
 * ------------------------------------------------------------------------------------------------------------- */

export type Clash = "draft" | "refused";

/** While a banner spans the top of the canvas, the minimap moves below it (54 px banner + 8 px), so nothing sits behind. */
const MinimapBelowBanner = () => (
  <style>{`[data-canvas-area] .react-flow__minimap{transform:translateY(62px)}`}</style>
);

/** A banner across the top of the canvas: positioned, on a white base, and (unless `minimapBelow` is off) with the minimap moved below it. */
const CanvasBanner = ({
  minimapBelow = true,
  ...banner
}: Omit<React.ComponentProps<typeof InlineBanner>, "className"> & {
  minimapBelow?: boolean;
}) => (
  <>
    {minimapBelow ? <MinimapBelowBanner /> : null}
    <InlineBanner {...banner} className={bannerStyle} />
  </>
);

export const clashOf = (query: URLSearchParams): Clash | null => {
  const value = query.get("clash");
  return value === "draft" || value === "refused" ? value : null;
};

export const ClashBanner = ({
  clash,
  flowId,
}: {
  clash: Clash;
  flowId: string | null;
}) => {
  const [confirming, setConfirming] = useState(false);
  // OPEN (lead, 1 Dec): what Load latest version does to the kept draft. Today: after a confirm, the saved version
  // loads and the draft is gone. Change only this handler.
  const loadLatest = () => {
    setConfirming(false);
    setQuery("clash", null);
  };
  return (
    <>
      <CanvasBanner
        role="status"
        data-edit-clash-banner={clash}
        icon
        // J4.4g/h draw the one line in regular weight, not the banner title's semibold.
        title={
          <span className={css({ fontWeight: "normal" })}>
            {clash === "draft"
              ? "This flow changed while you were editing. Your draft is kept here, unsaved."
              : "Not saved: 2 active schedules use the input Review month. Turn them off or keep the input."}
          </span>
        }
        action={
          clash === "draft" ? (
            <Button size="sm" variant="subtle" tone="neutral" onClick={() => setConfirming(true)}>
              Load latest version
            </Button>
          ) : (
            <Button
              size="sm"
              variant="subtle"
              tone="neutral"
              onClick={() => navigate(routePath({ page: "triggers", flowId }))}
            >
              Open Triggers
            </Button>
          )
        }
      />
      {confirming ? (
        <ConfirmDialog
          plain
          title="Load the latest version?"
          body="Your unsaved draft will be gone."
          action="Load latest version"
          onClose={() => setConfirming(false)}
          onConfirm={loadLatest}
        />
      ) : null}
    </>
  );
};

export const VersionBanner = ({
  version,
  viewing,
  onRestore,
}: {
  version: FlowVersion;
  viewing: number;
  onRestore?: () => void;
}) => {
  const labelCase = useVersionLabelCase();
  const entry = version.published.find((each) => each.n === viewing);
  const draft =
    version.state === "draft" ? version.current : version.current + 1;
  return (
    <CanvasBanner
      role="status"
      data-version-banner
      title={
        <>
          Viewing <VersionLabel number={versionName(viewing, labelCase)} state="Read-only" />
        </>
      }
      description={`Published ${entry?.at ?? ""} by ${entry?.by ?? ""}.${entry?.notes ? ` ${entry.notes.replace(/\.$/, "")}.` : ""}${onRestore ? ` Your edits stay in the ${versionName(draft, labelCase)} draft.` : ""}`}
      action={
        <span className={css({ display: "flex", gap: "2" })}>
          {onRestore ? (
            <Button size="sm" variant="ghost" tone="neutral" onClick={onRestore}>
              Restore this version
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="subtle"
            tone="neutral"
            onClick={() => setQuery("version", null)}
          >
            Back to draft
          </Button>
        </span>
      }
    />
  );
};

/** `?viewer=readonly`: the past-version banner for someone who cannot edit, with no Restore and no Back to draft. */
export const ViewerBanner = ({ version }: { version: FlowVersion }) => {
  const labelCase = useVersionLabelCase();
  return (
    <CanvasBanner
      minimapBelow={false}
      role="status"
      data-viewer-banner
      title={
        <>
          Viewing <VersionLabel number={versionName(version.current, labelCase)} state="Read-only" />
        </>
      }
      description="You can look at this flow and its runs. You can't change it."
    />
  );
};
