import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  latestTurnChanges,
  netElementLookupOf,
  projectLedger,
  recordedNetChanges,
  recordedNetChangesInputKey,
  turnIdsOf,
  type LedgerHistory,
  type LedgerProjection,
  type RecordedNetChange,
} from "@hashintel/brunch-agent";
import { Button, TextArea, Toggle } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { selectedLedgerAddresses } from "./comment-anchor";
import { shortQuote } from "./comment-messages";
import { LedgerDocument } from "./document";
import {
  canvasSelectionBasis,
  reflectionsNotInNet,
  tracedAddresses,
  type CanvasSelectionBasis,
} from "./selection";
import {
  changedAgainWithoutReasoning,
  changedWithoutReasoning,
  namedThroughNote,
  reflectionsSwitchLabel,
} from "./wording";

import type { LedgerCitation } from "../chat/markdown/ledger-record-link";
import type { PendingComments, PendingCommentsState } from "./comments";
import type { FoldedLedgerHistory } from "./history";
import type { SDCPN, SelectionItem } from "@hashintel/petrinaut-core";

const noticeStyle = css({
  color: "neutral.s90",
  textStyle: "xs",
  marginBottom: "3",
});

const throughStyle = css({ color: "neutral.s90" });

const basisStyle = css({
  fontSize: "sm",
  lineHeight: "[1.55]",
  borderWidth: "thin",
  borderColor: "blue.s50",
  backgroundColor: "blue.s05",
  borderRadius: "md",
  padding: "3",
  marginBottom: "4",
  "& h2": { fontWeight: "semibold", marginBottom: "2" },
  "& h3": { fontWeight: "medium", marginTop: "2" },
  "& ul": { listStyleType: "disc", paddingLeft: "5" },
  "& blockquote": { color: "neutral.s100", fontStyle: "italic" },
});

/**
 * Why the selected net elements are modelled as they are, from the Ledger:
 * the reflections behind them, then the turns that changed those no
 * reflection names.
 */
const SelectionBasis = ({
  basis: { trace, namedThrough, changedIn, changedAgainIn },
}: {
  basis: CanvasSelectionBasis;
}) => {
  const changedLines = [
    ...changedAgainIn.map((turn) => (
      <p key={`again-${turn.id}`}>
        {changedAgainWithoutReasoning(turn.excerpt)}
      </p>
    )),
    ...changedIn.map((turn) => (
      <p key={turn.id}>{changedWithoutReasoning(turn.excerpt)}</p>
    )),
  ];
  if (trace === undefined || trace.reflections.length === 0)
    return (
      <aside className={basisStyle} aria-label="Basis of the selection">
        {changedLines.length > 0 ? (
          changedLines
        ) : (
          <p>Brunch recorded no reasoning for the selected net elements.</p>
        )}
      </aside>
    );
  return (
    <aside className={basisStyle} aria-label="Basis of the selection">
      <h2>Why the selection is modelled this way</h2>
      <ul>
        {trace.reflections.map((reflection) => {
          const parent = namedThrough.get(reflection.address);
          return (
            <li key={reflection.address}>
              {reflection.text}
              {parent !== undefined && (
                <span className={throughStyle}>
                  {" "}
                  {namedThroughNote(parent)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {trace.claims.length > 0 && (
        <>
          <h3>Resting on</h3>
          <ul>
            {trace.claims.map((claim) => (
              <li key={claim.address}>
                {claim.text}
                {trace.superseded[claim.address] !== undefined &&
                  " (since replaced)"}
              </li>
            ))}
          </ul>
        </>
      )}
      {trace.turns.length > 0 && (
        <>
          <h3>From the conversation</h3>
          {trace.turns.map((turn) => (
            <blockquote key={turn.id}>“{turn.excerpt}”</blockquote>
          ))}
        </>
      )}
      {changedLines.length > 0 && (
        <div className={css({ marginTop: "2" })}>{changedLines}</div>
      )}
    </aside>
  );
};

/** Text selected in the Ledger, and where to offer a comment on it. */
type CommentTarget = {
  records: string[];
  quote: string;
  top: number;
  left: number;
};

const formWidth = 280;

const floatingStyle = css({
  position: "absolute",
  zIndex: "[10]",
  boxShadow: "md",
  borderRadius: "md",
});

const formStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "2",
  backgroundColor: "neutral.s00",
  borderWidth: "thin",
  borderColor: "neutral.s40",
  fontSize: "sm",
  "& blockquote": { color: "neutral.s90", fontStyle: "italic" },
});

const noPending: PendingCommentsState = { comments: [], sending: "idle" };
const subscribeToNothing = () => () => {};
const readNoPending = () => noPending;

/**
 * `recordedNetChanges` that derives again only when what it reads changes:
 * history is a new array on every streamed delta of a reply, which changes
 * nothing it reads.
 */
const keptRecordedNetChanges = () => {
  let kept:
    | { key: string; changes: RecordedNetChange[]; turns: string[] }
    | undefined;
  const derive = (history: LedgerHistory) => {
    try {
      return recordedNetChanges(history);
    } catch (error) {
      // The recorded changes only add to the basis of a selection, so the
      // Ledger still shows without them.
      // oxlint-disable-next-line no-console -- the pane has no other place to report the failure.
      console.error(error);
      return [];
    }
  };
  return (history: LedgerHistory) => {
    const key = recordedNetChangesInputKey(history);
    if (kept?.key !== key)
      kept = { key, changes: derive(history), turns: turnIdsOf(history) };
    return kept;
  };
};

const CommentForm = ({
  target,
  onAdd,
  onCancel,
}: {
  target: CommentTarget;
  onAdd: (text: string) => void;
  onCancel: () => void;
}) => {
  const [text, setText] = useState("");
  const add = () => {
    if (text.trim() !== "") onAdd(text.trim());
  };
  return (
    <div
      role="dialog"
      aria-label="Comment on the Ledger"
      className={`${floatingStyle} ${formStyle}`}
      style={{ top: target.top, left: target.left, width: formWidth }}
    >
      {target.quote !== "" && (
        <blockquote>“{shortQuote(target.quote)}”</blockquote>
      )}
      <TextArea
        aria-label="Comment"
        autoFocus
        autoResize
        rows={2}
        size="sm"
        placeholder="What should Brunch change or ask about?"
        value={text}
        onChange={setText}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) add();
        }}
      />
      <div
        className={css({ display: "flex", gap: "1", justifyContent: "end" })}
      >
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="xs" disabled={text.trim() === ""} onClick={add}>
          Add comment
        </Button>
      </div>
    </div>
  );
};

/** The Ledger records a selection in `root` touches, and where to offer a comment. */
const commentTargetOf = (
  root: HTMLElement,
  pane: HTMLElement,
): CommentTarget | undefined => {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0)
    return undefined;
  const range = selection.getRangeAt(0);
  const records = selectedLedgerAddresses(range, root);
  if (records.length === 0) return undefined;
  const bounds = range.getBoundingClientRect();
  const frame = pane.getBoundingClientRect();
  return {
    records,
    quote: selection.toString().trim(),
    top: bounds.bottom - frame.top + 4,
    left: Math.max(
      0,
      Math.min(bounds.left - frame.left, frame.width - formWidth),
    ),
  };
};

/**
 * The canvas the pane sits beside: the net open on it, its selection, and how
 * to set that selection.
 */
export interface LedgerCanvas {
  readonly net: SDCPN;
  readonly selection: readonly SelectionItem[];
  readonly select: (items: SelectionItem[]) => void;
}

/** The addresses of the records `LedgerDocument` draws. */
export const shownLedgerAddresses = (
  projection: LedgerProjection,
  showReflections: boolean,
): ReadonlySet<string> => {
  const entities = projection.sections
    .flatMap(({ kinds }) => kinds)
    .flatMap((group) => group.entities)
    .concat(projection.excluded);
  const records = [
    ...entities.flatMap(({ record, claims, reflections }) => [
      record,
      ...claims.flatMap((claim) => [claim.record, ...claim.history]),
      ...(showReflections ? reflections : []),
    ]),
    ...projection.questions.map(({ claim }) => claim),
    ...projection.owed.map(({ record }) => record),
    ...projection.met.flatMap((met) => [met.record, ...met.dischargedBy]),
    ...(showReflections ? projection.otherReflections : []),
  ];
  return new Set(records.map(({ address }) => address));
};

/**
 * The Ledger compiled from conversation history, read as a document beside
 * the canvas. With a canvas selection, it shows why the selection is modelled
 * as it is and marks the records behind it, and a reflection's net elements
 * can be selected on the canvas. With `comments`, the user can select text and
 * comment on the records it touches. Once `versionLoaded`, reflections on
 * elements the open net lacks are marked as not in this version. A `citation`
 * marks its record instead, until the selection changes or the user clears it.
 */
export const LedgerPane = ({
  history,
  citation,
  canvas,
  comments,
  highlightChanges = true,
  versionLoaded = false,
}: {
  history: FoldedLedgerHistory;
  citation?: LedgerCitation;
  canvas: LedgerCanvas;
  /** The editor's pending comments, which the composer sends to Brunch. */
  comments?: PendingComments;
  /** Mark what the latest turn changed; off once the user has moved past it. */
  highlightChanges?: boolean;
  /** The host has loaded another saved version of the net, which the open net builds on. */
  versionLoaded?: boolean;
}) => {
  const id = useId();
  const paneRef = useRef<HTMLElement>(null);
  const documentRef = useRef<HTMLDivElement>(null);
  const [showReflections, setShowReflections] = useState(false);
  const [target, setTarget] = useState<CommentTarget>();
  const [composing, setComposing] = useState<CommentTarget>();
  const pending = useSyncExternalStore(
    comments?.subscribe ?? subscribeToNothing,
    comments?.get ?? readNoPending,
  );
  const { ledger, messages } = history;
  const changed =
    highlightChanges && ledger
      ? latestTurnChanges({ messages }, ledger)
      : undefined;
  const [readRecordedChanges] = useState(keptRecordedNetChanges);
  const { changes, turns } = readRecordedChanges({ messages });
  const openNetElements = netElementLookupOf(canvas.net);
  const basis = useMemo(
    () =>
      canvasSelectionBasis({
        ledger,
        selection: canvas.selection,
        changes,
        turns,
        net: canvas.net,
      }),
    [ledger, canvas.selection, changes, turns, canvas.net],
  );
  const projection = ledger && projectLedger(ledger);
  const selectionKey = JSON.stringify(canvas.selection);
  // The latest citation, with the selection it marks its record under until it ends.
  const [cited, setCited] = useState<{
    citation?: LedgerCitation;
    selectionKey?: string;
  }>({});
  const needsReflections = (address: string) =>
    projection && !shownLedgerAddresses(projection, false).has(address);
  const citedAddress = cited.selectionKey && cited.citation?.address;
  if (citation !== cited.citation) {
    setCited({ citation, selectionKey });
    if (citation && needsReflections(citation.address))
      setShowReflections(true);
  } else if (citedAddress && selectionKey !== cited.selectionKey) {
    setCited({ citation });
  }
  const reflectionCount = {
    held: ledger?.reflections.length ?? 0,
    added:
      ledger?.reflections.filter(
        ({ address }) => changed?.get(address) === "added",
      ).length ?? 0,
  };
  const notInThisVersion =
    ledger && versionLoaded
      ? reflectionsNotInNet(ledger, openNetElements)
      : undefined;

  useEffect(() => {
    if (!citation) return;
    paneRef.current?.focus({ preventScroll: true });
    documentRef.current
      ?.querySelector("[data-traced]")
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [citation]);

  useEffect(() => {
    if (!comments) return;
    const onSelectionChange = () => {
      const root = documentRef.current;
      const pane = paneRef.current;
      setTarget(root && pane ? commentTargetOf(root, pane) : undefined);
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () =>
      document.removeEventListener("selectionchange", onSelectionChange);
  }, [comments]);

  const addComment = (text: string) => {
    if (!comments || !composing) return;
    comments.add({
      records: composing.records,
      ...(composing.quote !== "" ? { quote: composing.quote } : {}),
      text,
    });
    setComposing(undefined);
    document.getSelection()?.removeAllRanges();
  };

  return (
    <section
      ref={paneRef}
      aria-label="Ledger"
      tabIndex={-1}
      className={css({
        position: "relative",
        minWidth: "0",
        userSelect: "text",
        color: "neutral.s110",
        paddingX: "2",
        paddingBottom: "3",
      })}
    >
      {projection === undefined ? (
        <>
          {basis && <SelectionBasis basis={basis} />}
          <p className={noticeStyle}>Nothing is recorded in the Ledger yet.</p>
        </>
      ) : (
        <>
          <div
            className={css({
              display: "flex",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "2",
              fontSize: "xs",
              color: "neutral.s90",
              marginBottom: "3",
            })}
          >
            <Toggle
              aria-labelledby={`${id}-reflections`}
              size="xs"
              value={showReflections}
              onChange={(show) => {
                setShowReflections(show);
                if (!show && citedAddress && needsReflections(citedAddress))
                  setCited({ citation });
              }}
            />
            <span id={`${id}-reflections`}>
              {reflectionsSwitchLabel(reflectionCount)}
            </span>
            {citedAddress && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  paneRef.current?.focus({ preventScroll: true });
                  setCited({ citation });
                }}
              >
                Clear highlight
              </Button>
            )}
          </div>
          {basis && <SelectionBasis basis={basis} />}
          <div ref={documentRef}>
            <LedgerDocument
              projection={projection}
              options={{
                traced: citedAddress
                  ? new Set([citedAddress])
                  : tracedAddresses(basis?.trace),
                changed: changed ?? new Map(),
                showReflections,
                ...(notInThisVersion ? { notInThisVersion } : {}),
                openNetElements,
                onSelectNetElements: canvas.select,
                comments: {
                  pending: pending.comments,
                  open: projection.openComments,
                  editable:
                    comments !== undefined &&
                    pending.sending !== "pending" &&
                    pending.sending !== "uncertain",
                  onEdit: (commentId, text) => comments?.edit(commentId, text),
                  onRemove: (commentId) => comments?.remove(commentId),
                },
              }}
            />
          </div>
        </>
      )}
      {target && !composing && (
        <div
          className={floatingStyle}
          style={{ top: target.top, left: target.left }}
        >
          <Button
            size="xs"
            // Keeps the selection, so the click lands before it collapses.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setComposing(target)}
          >
            Comment
          </Button>
        </div>
      )}
      {composing && (
        <CommentForm
          target={composing}
          onAdd={addComment}
          onCancel={() => setComposing(undefined)}
        />
      )}
    </section>
  );
};
