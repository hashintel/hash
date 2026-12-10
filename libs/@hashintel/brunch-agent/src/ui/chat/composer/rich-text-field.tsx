import { ComposerPrimitive } from "@assistant-ui/react";
import { LexicalComposerInput } from "@assistant-ui/react-lexical";

import { css } from "@hashintel/ds-helpers/css";

import {
  type EntityLookup,
  EntityTrigger,
} from "./rich-text-field/entity-lookup";
import {
  type ComposerFieldHandle,
  FieldHandlePlugin,
} from "./rich-text-field/field-handle-plugin";
import { FormEnterPlugin } from "./rich-text-field/form-enter-plugin";
import { ReferenceChip, ReferenceTrigger } from "./rich-text-field/references";

import type { TriggerAdapter } from "@assistant-ui/react";
import type { ReactNode, Ref } from "react";

export type { ComposerFieldHandle } from "./rich-text-field/field-handle-plugin";
export type { EntityLookup } from "./rich-text-field/entity-lookup";

// Caps how tall the field grows before it scrolls, as the textarea did.
const fieldMaxHeight = 160;

const fieldStyle = css({
  position: "relative",
  flex: "[1]",
  minWidth: "[0]",
  display: "flex",
});

// The textarea's metrics, on the input's wrapper (which scrolls) and its
// editable element.
const editorStyle = css({
  position: "relative",
  flex: "[1]",
  minWidth: "[0]",
  maxHeight: `[${fieldMaxHeight}px]`,
  "& .aui-lexical-input": {
    minHeight: "[30px]",
    paddingX: "2",
    paddingY: "[5px]",
    outline: "none",
    color: "neutral.fg.body",
    fontSize: "sm",
    fontWeight: "medium",
    lineHeight: "[1.4]",
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
  },
  "& .aui-lexical-placeholder": {
    position: "absolute",
    top: "[5px]",
    left: "2",
    color: "neutral.s70",
    fontSize: "sm",
    fontWeight: "medium",
    lineHeight: "[1.4]",
    pointerEvents: "none",
    userSelect: "none",
  },
});

export type ComposerRichTextFieldProps = {
  /** The host's focus requests. */
  readonly ref?: Ref<ComposerFieldHandle>;
  /** `$`: the net's named elements. Without it, `$` is plain text. */
  readonly netElements?: TriggerAdapter;
  /** `#`: looks up the host's entities. Without it, `#` is plain text. */
  readonly entities?: EntityLookup;
  /** Further plugins of the rich input, rendered inside its editor context. */
  readonly children?: ReactNode;
};

/**
 * The message field: assistant-ui's rich input on the composer's one draft.
 * A reference picked from `$` or `#` shows as an atomic chip with its readable
 * name, while the draft (and so the sent text) holds its directive. Enter
 * submits the enclosing `ComposerPrimitive.Root` form, as the textarea input
 * does; it holds no text of its own.
 */
export const ComposerRichTextField = ({
  ref,
  netElements,
  entities,
  children,
}: ComposerRichTextFieldProps) => (
  <ComposerPrimitive.TriggerPopoverRoot>
    <div className={fieldStyle} data-composer-field>
      {netElements && (
        <ReferenceTrigger char="$" label="Net elements" adapter={netElements} />
      )}
      {entities && <EntityTrigger lookup={entities} />}
      <LexicalComposerInput
        className={editorStyle}
        placeholder="Continue iterating..."
        aria-label="Message AI assistant"
        // Escape keeps the draft.
        cancelOnEscape={false}
        directiveChip={ReferenceChip}
        submitMode="none"
      >
        <FormEnterPlugin />
        <FieldHandlePlugin ref={ref} />
        {children}
      </LexicalComposerInput>
    </div>
  </ComposerPrimitive.TriggerPopoverRoot>
);
