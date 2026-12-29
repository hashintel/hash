import { useEffect, useRef, useState } from "react";

import { Button, TextArea, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { shortQuote } from "./comment-messages";
import { reflectionSelection } from "./selection";
import { reasoningAboutTheNetHeading } from "./wording";

import type {
  CommentRecord,
  LedgerChange,
  LedgerComment,
  LedgerProjection,
  NetElementLookup,
  ProjectedClaim,
  ProjectedEntity,
  ProjectedObligation,
  ProjectedQuestion,
  ReflectionRecord,
} from "@hashintel/brunch-agent";
import type { SelectionItem } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

const documentStyle = css({
  fontSize: "sm",
  lineHeight: "[1.65]",
  overflowWrap: "anywhere",
  "& :is(h1, h2, h3)": {
    fontWeight: "semibold",
    marginTop: "6",
    marginBottom: "3",
  },
  "& h1": { textStyle: "xl", marginTop: "0" },
  "& h2": { textStyle: "lg" },
  "& h3": { textStyle: "sm" },
  "& ul": { listStyleType: "disc", paddingLeft: "5", marginBottom: "3" },
  "& ul ul": { marginBottom: "0" },
  // While a selection is traced, records outside the trace recede, but only
  // when a traced record is shown: the trace may reach only hidden reflections.
  "&[data-tracing]:has([data-traced]) [data-ledger-address]:not([data-traced])":
    {
      opacity: "[0.4]",
    },
});

const recordStyle = css({
  borderRadius: "sm",
  transition: "[background-color 150ms, box-shadow 150ms, opacity 150ms]",
  // The latest turn's changes carry a word as well as a tint. As generated
  // content, the word is in Chrome's accessibility tree but not in the DOM
  // text that selections and comment quotes take.
  "&[data-ledger-change]": {
    backgroundColor: "green.s10",
    boxDecorationBreak: "clone",
  },
  "&[data-ledger-change]::before": {
    marginRight: "1",
    paddingX: "1",
    borderRadius: "sm",
    backgroundColor: "green.s20",
    color: "green.s110",
    fontSize: "xxs",
    fontStyle: "normal",
    fontWeight: "semibold",
    letterSpacing: "[0.02em]",
    textTransform: "uppercase",
    verticalAlign: "[1px]",
  },
  "&[data-ledger-change=added]::before": { content: '"New"' },
  "&[data-ledger-change=updated]::before": { content: '"Updated"' },
  "&[data-traced]": {
    backgroundColor: "blue.s40",
    boxShadow: "[0 0 0 2px {colors.blue.s70}]",
    boxDecorationBreak: "clone",
    paddingX: "0.5",
    fontWeight: "medium",
  },
  "&[data-commented]": {
    textDecorationLine: "underline",
    textDecorationStyle: "dashed",
    textDecorationColor: "yellow.s90",
    textUnderlineOffset: "[3px]",
  },
});

const qualifierStyle = css({ color: "neutral.s90" });

const reflectionStyle = css({ color: "neutral.s100", fontStyle: "italic" });

const notInVersionStyle = css({
  color: "neutral.s90",
  textStyle: "xs",
  borderWidth: "thin",
  borderColor: "neutral.s40",
  borderRadius: "sm",
  paddingX: "1",
  whiteSpace: "nowrap",
});

const openMarkStyle = css({
  marginLeft: "1",
  paddingX: "1.5",
  borderRadius: "full",
  backgroundColor: "yellow.s40",
  color: "neutral.s120",
  fontSize: "xxs",
  fontWeight: "medium",
  lineHeight: "[1.5]",
  cursor: "default",
});

const noteStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  marginY: "1",
  paddingX: "2",
  paddingY: "1.5",
  borderLeftWidth: "[2px]",
  borderColor: "yellow.s60",
  backgroundColor: "yellow.s10",
  borderRadius: "sm",
  "& blockquote": { color: "neutral.s90", fontStyle: "italic" },
});

/** The user's comments on the Ledger, as the document shows them. */
interface LedgerCommentMarks {
  /** Written but not yet sent; each shows under the first record it is on. */
  readonly pending: readonly LedgerComment[];
  /** Sent, and not yet resolved by Brunch. */
  readonly open: readonly CommentRecord[];
  /** False while the pending comments are being sent. */
  readonly editable: boolean;
  readonly onEdit: (id: string, text: string) => void;
  readonly onRemove: (id: string) => void;
}

/** What the document shows besides the records themselves. */
export interface LedgerDocumentOptions {
  /** Record addresses to mark, such as those behind the canvas selection. */
  readonly traced: ReadonlySet<string>;
  /** What the latest turn added or changed, by address. */
  readonly changed: ReadonlyMap<string, LedgerChange>;
  /** Whether to show the agent's reflections under the entities they concern. */
  readonly showReflections: boolean;
  /** Select a reflection's net elements on the canvas. */
  readonly onSelectNetElements: (items: SelectionItem[]) => void;
  /** Finds a reflection's net elements in the net open on the canvas. */
  readonly openNetElements: NetElementLookup;
  readonly comments?: LedgerCommentMarks;
  /** Reflections on net elements the open version lacks, by address. */
  readonly notInThisVersion?: ReadonlySet<string>;
}

/** The options, with the occurrence each record first appears at. */
interface DocumentContext extends LedgerDocumentOptions {
  readonly firstShownIn: ReadonlyMap<string, string>;
}

/**
 * The first occurrence of each record, in document order. Claims include
 * the path they are shown at: one can appear in the history of several.
 */
export const firstShownIn = (
  projection: LedgerProjection,
  showReflections: boolean,
): ReadonlyMap<string, string> => {
  const first = new Map<string, string>();
  const show = (within: string, address: string) => {
    if (!first.has(address)) first.set(address, within);
  };
  const showClaims = (under: string, claims: readonly ProjectedClaim[]) => {
    // Refinements can nest thousands deep, so this keeps its own stack.
    const waiting = claims
      .map((claim) => ({ within: under, claim }))
      .toReversed();
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const { record, history, refinements } = next.claim;
      const path = `${next.within}/${record.address}`;
      show(path, record.address);
      for (const { record: earlier } of history)
        show(`${path}/${earlier.address}`, earlier.address);
      for (const claim of refinements.toReversed())
        waiting.push({ within: path, claim });
    }
  };
  const showEntity = ({ record, claims, reflections }: ProjectedEntity) => {
    show(record.address, record.address);
    showClaims(record.address, claims);
    if (showReflections)
      for (const reflection of reflections)
        show(record.address, reflection.address);
  };
  for (const section of projection.sections)
    for (const group of section.kinds) group.entities.forEach(showEntity);
  for (const { claims, candidates } of projection.questions)
    showClaims("questions", [...claims, ...candidates]);
  for (const { record } of projection.owed) show("owed", record.address);
  for (const { record, dischargedBy } of projection.met) {
    show("met", record.address);
    for (const reflection of dischargedBy)
      show(record.address, reflection.address);
  }
  projection.excluded.forEach(showEntity);
  if (showReflections)
    for (const reflection of projection.otherReflections)
      show("other-reflections", reflection.address);
  return first;
};

const OpenCommentMark = ({
  comments,
}: {
  comments: readonly CommentRecord[];
}) => (
  <Tooltip
    content={comments.map((comment) => (
      <p key={comment.id}>{comment.text}</p>
    ))}
  >
    <button
      type="button"
      className={openMarkStyle}
      aria-label={`Comments waiting for Brunch: ${comments
        .map(({ text }) => text)
        .join(" · ")}`}
    >
      {comments.length}
    </button>
  </Tooltip>
);

const PendingCommentNote = ({
  comment,
  marks,
}: {
  comment: LedgerComment;
  marks: LedgerCommentMarks;
}) => {
  const [originalText, setOriginalText] = useState<string>();
  return (
    <div
      className={noteStyle}
      data-pending-comment={comment.id}
      aria-label="Comment not yet sent"
    >
      {comment.quote !== undefined && (
        <blockquote>“{shortQuote(comment.quote)}”</blockquote>
      )}
      {originalText === undefined ? (
        <>
          <span>{comment.text}</span>
          <span className={css({ display: "flex", gap: "1" })}>
            <Button
              size="xs"
              variant="ghost"
              disabled={!marks.editable}
              onClick={() => setOriginalText(comment.text)}
            >
              Edit
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!marks.editable}
              onClick={() => marks.onRemove(comment.id)}
            >
              Remove
            </Button>
          </span>
        </>
      ) : (
        <>
          <TextArea
            aria-label="Comment"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- choosing Edit explicitly moves focus into the comment
            autoFocus
            autoResize
            rows={2}
            size="sm"
            disabled={!marks.editable}
            value={comment.text}
            onChange={(text) => marks.onEdit(comment.id, text)}
          />
          <span className={css({ display: "flex", gap: "1" })}>
            <Button
              size="xs"
              disabled={comment.text.trim() === "" || !marks.editable}
              onClick={() => {
                marks.onEdit(comment.id, comment.text.trim());
                setOriginalText(undefined);
              }}
            >
              Save
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!marks.editable}
              onClick={() => {
                marks.onEdit(comment.id, originalText);
                setOriginalText(undefined);
              }}
            >
              Cancel
            </Button>
          </span>
        </>
      )}
    </div>
  );
};

/**
 * One record occurrence, identified by `within`. The same address can mark
 * several occurrences; its pending comments show only at the first.
 */
const RecordMark = ({
  address,
  within,
  options,
  children,
}: {
  address: string;
  within: string;
  options: DocumentContext;
  children: ReactNode;
}) => {
  const marks = options.comments;
  const open =
    marks?.open.filter(({ records }) => records.includes(address)) ?? [];
  const notes =
    options.firstShownIn.get(address) === within
      ? (marks?.pending.filter(({ records }) => records[0] === address) ?? [])
      : [];
  return (
    <>
      <span
        className={recordStyle}
        data-ledger-address={address}
        data-ledger-change={options.changed.get(address)}
        data-traced={options.traced.has(address) ? "" : undefined}
        data-commented={
          marks?.pending.some(({ records }) => records.includes(address))
            ? ""
            : undefined
        }
      >
        {children}
      </span>
      {open.length > 0 && <OpenCommentMark comments={open} />}
      {marks &&
        notes.map((comment) => (
          <PendingCommentNote
            key={comment.id}
            comment={comment}
            marks={marks}
          />
        ))}
    </>
  );
};

const qualifiers = (...parts: string[]) => (
  <span className={qualifierStyle}> — {parts.join(" · ")}</span>
);

const ClaimItem = ({
  claim: { record, lead, history, stale, refinements },
  within,
  context,
  options,
}: {
  claim: ProjectedClaim;
  /** What the claim is shown under. */
  within: string;
  /** A line shown first beneath the claim. */
  context?: string;
  options: DocumentContext;
}) => {
  const path = `${within}/${record.address}`;
  return (
    <li>
      {lead}
      <RecordMark address={record.address} within={path} options={options}>
        {record.text}
        {qualifiers(
          record.origin,
          record.status,
          ...(stale.length > 0 ? ["stale"] : []),
        )}
      </RecordMark>
      {(context !== undefined ||
        stale.length + history.length + refinements.length > 0) && (
        <ul>
          {context !== undefined && (
            <li className={qualifierStyle}>{context}</li>
          )}
          {stale.map(({ rests, on, problem }) => (
            <li key={`${rests} ${on.address}`} className={qualifierStyle}>
              It {rests} “{on.text}”, which {problem}.
            </li>
          ))}
          {history.map(({ record: earlier, by }) => (
            <li key={earlier.address}>
              <RecordMark
                address={earlier.address}
                within={`${path}/${earlier.address}`}
                options={options}
              >
                {by === "superseded" ? <s>{earlier.text}</s> : earlier.text}
                {qualifiers(by)}
              </RecordMark>
            </li>
          ))}
          {refinements.map((claim) => (
            <ClaimItem
              key={claim.record.address}
              claim={claim}
              within={path}
              options={options}
            />
          ))}
        </ul>
      )}
    </li>
  );
};

/** One item under Open questions: a conflict with its accounts, or a claim with what is in question about it. */
const QuestionItem = ({
  question: { kind, claims, candidates, context },
  options,
}: {
  question: ProjectedQuestion;
  options: DocumentContext;
}) =>
  kind === "conflict" ? (
    <li>
      <span className={qualifierStyle}>{context}</span>
      <ul>
        {[...claims, ...candidates].map((claim) => (
          <ClaimItem
            key={claim.record.address}
            claim={claim}
            within="questions"
            options={options}
          />
        ))}
      </ul>
    </li>
  ) : (
    claims.map((claim) => (
      <ClaimItem
        key={claim.record.address}
        claim={claim}
        within="questions"
        context={context}
        options={options}
      />
    ))
  );

const ReflectionItem = ({
  reflection,
  within,
  options,
}: {
  reflection: ReflectionRecord;
  within: string;
  options: DocumentContext;
}) => {
  const items = reflectionSelection(reflection, options.openNetElements);
  const { onSelectNetElements } = options;
  return (
    <li>
      <RecordMark
        address={reflection.address}
        within={within}
        options={options}
      >
        <span className={reflectionStyle}>{reflection.text}</span>
      </RecordMark>
      {options.notInThisVersion?.has(reflection.address) && (
        <>
          {" "}
          <span className={notInVersionStyle}>not in this version</span>
        </>
      )}
      {items.length > 0 && (
        <>
          {" "}
          <Button
            size="xxs"
            variant="ghost"
            onClick={() => onSelectNetElements(items)}
          >
            Show in net
          </Button>
        </>
      )}
    </li>
  );
};

const EntityItem = ({
  entity: { record, claims, reflections },
  options,
  withKind = false,
}: {
  entity: ProjectedEntity;
  options: DocumentContext;
  withKind?: boolean;
}) => {
  const shownReflections = options.showReflections ? reflections : [];
  return (
    <li>
      <RecordMark
        address={record.address}
        within={record.address}
        options={options}
      >
        <strong>{record.name}</strong>
        {qualifiers(
          ...(withKind ? [record.kind] : []),
          ...(record.external ? ["external"] : []),
          record.origin,
          record.status,
        )}
      </RecordMark>
      {claims.length + shownReflections.length > 0 && (
        <ul>
          {claims.map((claim) => (
            <ClaimItem
              key={claim.record.address}
              claim={claim}
              within={record.address}
              options={options}
            />
          ))}
          {shownReflections.map((reflection) => (
            <ReflectionItem
              key={reflection.address}
              reflection={reflection}
              within={record.address}
              options={options}
            />
          ))}
        </ul>
      )}
    </li>
  );
};

const ObligationItem = ({
  obligation: { record, concerns },
  within,
  options,
  children,
}: {
  obligation: ProjectedObligation;
  within: string;
  options: DocumentContext;
  children?: ReactNode;
}) => (
  <li>
    <RecordMark address={record.address} within={within} options={options}>
      {record.text}
      {concerns.length > 0 && qualifiers(concerns.join(", "))}
    </RecordMark>
    {children}
  </li>
);

/**
 * The Ledger read as a document: the user skin's sections and wording, with
 * every record occurrence marked by its address so a selection or a comment
 * can resolve to the records it touches.
 */
export const LedgerDocument = ({
  projection,
  options,
}: {
  projection: LedgerProjection;
  options: LedgerDocumentOptions;
}) => {
  const articleRef = useRef<HTMLElement>(null);
  const tracedKey = [...options.traced].join(" ");
  useEffect(() => {
    if (tracedKey === "") return;
    articleRef.current
      ?.querySelector("[data-traced]")
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [tracedKey]);
  const documentContext: DocumentContext = {
    ...options,
    firstShownIn: firstShownIn(projection, options.showReflections),
  };
  return (
    <article
      ref={articleRef}
      className={documentStyle}
      data-testid="ledger-document"
      data-tracing={options.traced.size > 0 ? "" : undefined}
    >
      <h1>{projection.title}</h1>
      {projection.sections.map((section) => (
        <section key={section.title}>
          <h2>{section.title}</h2>
          {section.kinds.map((group) => (
            <section key={group.kind}>
              <h3>{group.label}</h3>
              <ul>
                {group.entities.map((entity) => (
                  <EntityItem
                    key={entity.record.address}
                    entity={entity}
                    options={documentContext}
                  />
                ))}
              </ul>
            </section>
          ))}
        </section>
      ))}
      {projection.questions.length > 0 && (
        <section>
          <h2>Open questions</h2>
          <ul>
            {projection.questions.map((question) => (
              <QuestionItem
                key={question.claims[0]?.record.address}
                question={question}
                options={documentContext}
              />
            ))}
          </ul>
        </section>
      )}
      {projection.owed.length > 0 && (
        <section>
          <h2>Checks still owed</h2>
          <ul>
            {projection.owed.map((obligation) => (
              <ObligationItem
                key={obligation.record.address}
                obligation={obligation}
                within="owed"
                options={documentContext}
              />
            ))}
          </ul>
        </section>
      )}
      {projection.met.length > 0 && (
        <section>
          <h2>Checks met</h2>
          <ul>
            {projection.met.map((obligation) => (
              <ObligationItem
                key={obligation.record.address}
                obligation={obligation}
                within="met"
                options={documentContext}
              >
                <ul>
                  {obligation.dischargedBy.map((reflection) => (
                    <ReflectionItem
                      key={reflection.address}
                      reflection={reflection}
                      within={obligation.record.address}
                      options={documentContext}
                    />
                  ))}
                </ul>
              </ObligationItem>
            ))}
          </ul>
        </section>
      )}
      {projection.excluded.length > 0 && (
        <section>
          <h2>Excluded from the model</h2>
          <ul>
            {projection.excluded.map((entity) => (
              <EntityItem
                key={entity.record.address}
                entity={entity}
                options={documentContext}
                withKind
              />
            ))}
          </ul>
        </section>
      )}
      {options.showReflections && projection.otherReflections.length > 0 && (
        <section>
          <h2>{reasoningAboutTheNetHeading}</h2>
          <ul>
            {projection.otherReflections.map((reflection) => (
              <ReflectionItem
                key={reflection.address}
                reflection={reflection}
                within="other-reflections"
                options={documentContext}
              />
            ))}
          </ul>
        </section>
      )}
    </article>
  );
};
