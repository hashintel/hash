/**
 * @layerRoot website.net-import
 * @role Asks a visitor which of the nets they made before to import, and imports the ones they choose
 */

import { useDialogContext } from "@ark-ui/react/dialog";
import { useId, useReducer, useRef, useState } from "react";

import { Button, Dialog } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ChoiceStep } from "./import-nets-dialog/choice-step";
import {
  MigrationMark,
  type MigrationMarkState,
} from "./import-nets-dialog/migration-mark";
import { ProgressStep } from "./import-nets-dialog/progress-step";
import { ResultStep } from "./import-nets-dialog/result-step";
import {
  advanceImportFlow,
  netInFlight,
  netsToImport,
  reportOf,
  runProgress,
  startImportFlow,
  type ImportFlow,
  type ImportReport,
} from "./import-nets-dialog/shared/import-flow";
import { Reveal } from "./import-nets-dialog/shared/reveal";
import { countOf } from "./import-nets-dialog/shared/wording";

import type { StoredNet, UnreadableNet } from "./stored-net";

export type { ImportReport } from "./import-nets-dialog/shared/import-flow";

const contentStyle = css({
  maxWidth: "[560px]",
});

const stageStyle = css({
  display: "flex",
  flexDirection: "column",
  paddingTop: "2",
});

const footerStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "4",
  width: "full",
  minHeight: "[32px]",
});

const noteStyle = css({
  margin: "[0]",
  textStyle: "xs",
  color: "fg.muted",
});

/** The button keeps its width and its one line, and the note beside it wraps. */
const actionStyle = css({
  flexShrink: "0",
  whiteSpace: "nowrap",
});

const noUnreadable: readonly UnreadableNet[] = [];

const byMostRecentEdit = (left: StoredNet, right: StoredNet): number =>
  right.lastUpdated.localeCompare(left.lastUpdated);

const wait = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

/**
 * The least time one net stays on screen. An import takes a few milliseconds,
 * and a step that is gone before it is seen reads as a flicker: a short run
 * takes about a second, a long one moves faster per net.
 */
const paceOf = (total: number): number =>
  Math.min(260, Math.max(45, Math.round(1100 / total)));

/** The pause on a full bar before the result replaces it. */
const restBeforeResult = 360;

/** Why the import of a net failed, or null when it was imported. */
const failureOf = async (
  importNet: (net: StoredNet) => Promise<void>,
  net: StoredNet,
): Promise<string | null> => {
  try {
    await importNet(net);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const markStateOf = (
  flow: ImportFlow,
  imported: number,
): MigrationMarkState => {
  if (flow.step === "importing") {
    return "moving";
  }
  return flow.step === "finished" && imported > 0 ? "arrived" : "waiting";
};

/** The line beside the button: what the answer in hand does to the nets. */
const noteOf = (flow: ImportFlow, total: number): string => {
  if (flow.step === "importing") {
    return "Keep this tab open.";
  }
  if (flow.step === "finished") {
    return "";
  }
  if (flow.choice === "none") {
    return total === 1
      ? "Your net stays in this browser. You can import it later at /import."
      : "Your nets stay in this browser. You can import them later at /import.";
  }
  return total === 1
    ? "Nothing is deleted."
    : "Nothing is deleted. Nets you don’t import stay in this browser.";
};

/**
 * A button that closes the dialog it is in. The dialog fades out first and
 * reports the close once it is gone.
 */
const CloseButton = ({
  tone,
  takesFocus = false,
  describedBy,
  children,
}: {
  tone: "brand" | "neutral";
  /** Whether the button takes the focus when it appears. */
  takesFocus?: boolean;
  /** The id of the text a screen reader reads with the button. */
  describedBy?: string;
  children: string;
}) => {
  const dialog = useDialogContext();

  return (
    <Button
      aria-describedby={describedBy}
      // eslint-disable-next-line jsx-a11y/no-autofocus -- it replaces the button the visitor pressed, which had the focus
      autoFocus={takesFocus}
      className={actionStyle}
      onClick={() => dialog.setOpen(false)}
      size="sm"
      tone={tone}
      variant="solid"
    >
      {children}
    </Button>
  );
};

type ImportNetsDialogProps = {
  /** The nets the visitor can import. At least one. */
  nets: readonly StoredNet[];
  /** Saved entries that cannot be read. They are named and never imported. */
  unreadable?: readonly UnreadableNet[];
  /**
   * Imports one net. Nets are imported one after another, and a rejection is
   * shown as that net's failure, with its message.
   */
  importNet: (net: StoredNet) => Promise<void>;
  /**
   * Called once the dialog has closed, with what the import did. Each list of
   * the report has the most recently edited net first.
   */
  onClose: (report: ImportReport) => void;
};

/**
 * Asks a visitor which of the nets they made before to import: all of them,
 * the ones they pick, or none. It imports the chosen nets one after another
 * and ends on what was imported, left and failed.
 *
 * The visitor answers to close it: it has no close button, and Escape and a
 * click outside do nothing.
 */
export const ImportNetsDialog = ({
  nets,
  unreadable = noUnreadable,
  importNet,
  onClose,
}: ImportNetsDialogProps) => {
  // Taken once, so "edited 3 days ago" does not change while the dialog is open.
  const [now] = useState(() => Date.now());
  const ordered = nets.toSorted(byMostRecentEdit);
  const ids = ordered.map((net) => net.id);
  const [flow, send] = useReducer(advanceImportFlow, ids, startImportFlow);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const resultHeadingId = useId();

  const netOf = (id: string | null | undefined): StoredNet | undefined =>
    ordered.find((net) => net.id === id);

  const run = async (queue: readonly string[]) => {
    send({ type: "started", ids: queue });
    const pace = paceOf(queue.length);
    for (const id of queue) {
      const net = netOf(id);
      if (net !== undefined) {
        // One at a time: the bar counts nets, and the browser's storage takes writes in turn.
        const [failure] = await Promise.all([
          failureOf(importNet, net),
          wait(pace),
        ]);
        send({ type: "settled", outcome: { id, failure } });
      }
    }
    await wait(restBeforeResult);
    send({ type: "finished" });
  };

  const queue = netsToImport(flow, ids);
  const progress = runProgress(flow);
  const report = reportOf(flow, ids);
  const importedIds = new Set(report.imported);
  const imported = ordered.filter((net) => importedIds.has(net.id));
  const failed = flow.outcomes.flatMap((outcome) => {
    const net = netOf(outcome.id);
    return outcome.failure === null || net === undefined
      ? []
      : [{ net, failure: outcome.failure }];
  });

  return (
    <Dialog
      aria-label="Import your nets"
      className={contentStyle}
      // The dialog's type leaves out the null a ref starts with, which the dialog handles.
      initialFocusRef={headingRef as React.RefObject<HTMLHeadingElement>}
      onClose={() => onClose(report)}
      shouldCloseOn="none"
      variant="plain"
    >
      <Dialog.Body>
        <div className={stageStyle}>
          <MigrationMark state={markStateOf(flow, imported.length)} />
          <Reveal open={flow.step === "choosing"}>
            <ChoiceStep
              flow={flow}
              headingRef={headingRef}
              nets={ordered}
              now={now}
              onEvent={send}
              unreadable={unreadable}
            />
          </Reveal>
          <Reveal open={flow.step === "importing"}>
            <ProgressStep
              net={netOf(netInFlight(flow) ?? flow.queue.at(-1))}
              settled={progress.settled}
              total={progress.total}
            />
          </Reveal>
          <Reveal open={flow.step === "finished"}>
            <ResultStep
              failed={failed}
              headingId={resultHeadingId}
              imported={imported}
              left={report.left.length}
              onRetry={() => {
                void run(report.failed);
              }}
            />
          </Reveal>
        </div>
      </Dialog.Body>
      <Dialog.Footer>
        <div className={footerStyle}>
          <p className={noteStyle}>{noteOf(flow, ordered.length)}</p>
          {flow.step === "finished" ? (
            // The focus lands on this button, so the result is read with it.
            <CloseButton
              describedBy={resultHeadingId}
              key="done"
              takesFocus
              tone="brand"
            >
              Done
            </CloseButton>
          ) : null}
          {flow.step !== "finished" && flow.choice === "none" ? (
            <CloseButton tone="neutral">Continue without importing</CloseButton>
          ) : null}
          {flow.step !== "finished" && flow.choice !== "none" ? (
            <Button
              className={actionStyle}
              disabled={queue.length === 0}
              loading={flow.step === "importing"}
              onClick={() => {
                void run(queue);
              }}
              size="sm"
              tone="brand"
              variant="solid"
            >
              {queue.length === 0
                ? "Import nets"
                : `Import ${countOf(queue.length, "net")}`}
            </Button>
          ) : null}
        </div>
      </Dialog.Footer>
    </Dialog>
  );
};
