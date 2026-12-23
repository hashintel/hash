import { use, useEffect, useLayoutEffect, useRef, useState } from "react";

import { Tooltip } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import {
  CODE_FONT_FAMILY,
  CODE_FONT_FEATURES,
  CODE_FONT_VARIATIONS,
} from "../shared/ui-constants";
import { AssistantPrompt } from "./code-editor/assistant-prompt";
import { FocusOnRequest } from "./code-editor/focus-on-request";
import { MonacoContext } from "./context";
import { releaseReplacedModels } from "./release-replaced-models";

import type { CodeAssistant } from "./code-assistant";
import type { MonacoContextValue } from "./context";
import type { EditorProps, Monaco } from "@monaco-editor/react";
import type { editor } from "monaco-editor";

// -- Single-line constants ----------------------------------------------------

const SINGLE_LINE_HEIGHT = 16;
const SINGLE_LINE_PADDING_Y = 6;
const SINGLE_LINE_TOTAL_HEIGHT = SINGLE_LINE_HEIGHT + SINGLE_LINE_PADDING_Y * 2;

// -- Styles -------------------------------------------------------------------

const multiLineContainerStyle = cva({
  base: {
    position: "relative",
    // A column, so that the request line of the assistant takes its height
    // from the code and not from below the box.
    display: "flex",
    flexDirection: "column",
    borderWidth: "[1px]",
    borderStyle: "solid",
    borderColor: "neutral.bd.subtle",
    borderRadius: "lg",
    overflow: "hidden",
    marginInline: "0",
    "[data-subview-full-width-code] &": {
      borderColor: "[transparent]",
      borderRadius: "[0]",
      marginInline: "[calc(-1 * var(--subview-content-inline-padding, 0px))]",
      boxShadow: "[none]",
    },
    // The inline margin changes at once: a transition on it would resize the
    // editor on every frame of a section's animation.
    "[data-subview-animate] &": {
      transition:
        "[border-color 240ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 240ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 240ms cubic-bezier(0.22, 1, 0.36, 1)]",
      "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
    },
    _focusWithin: {
      boxShadow: "[0px 0px 0px 2px {colors.neutral.a25}]",
    },
  },
  variants: {
    hasError: {
      true: {
        borderColor: "red.s90",
        _focusWithin: {
          boxShadow: "[0px 0px 0px 2px {colors.red.a25}]",
        },
      },
    },
    isReadOnly: {
      true: {
        filter: "[grayscale(20%) brightness(98%)]",
        cursor: "not-allowed",
      },
      false: {},
    },
  },
});

const singleLineContainerStyle = cva({
  base: {
    position: "relative",
    borderWidth: "[1px]",
    borderStyle: "solid",
    borderColor: "neutral.bd.subtle",
    borderRadius: "lg",
    overflow: "hidden",
    // Literal: Panda's extractor cannot resolve interpolated constants.
    height: "[28px]",
    flex: "1",
    minWidth: "[0]",
    transition: "[border-color 0.15s ease, box-shadow 0.15s ease]",
    _hover: {
      borderColor: "neutral.bd.subtle.hover",
    },
    _focusWithin: {
      borderColor: "neutral.bd.subtle",
      boxShadow: "[0px 0px 0px 2px {colors.neutral.a25}]",
    },
  },
  variants: {
    isReadOnly: {
      true: {
        filter: "[grayscale(20%) brightness(98%)]",
        cursor: "not-allowed",
      },
      false: {},
    },
    hasError: {
      true: {
        borderColor: "red.s90",
        _hover: { borderColor: "red.s90" },
        _focusWithin: {
          borderColor: "red.s90",
          boxShadow: "[0px 0px 0px 2px {colors.red.a25}]",
        },
      },
    },
    frameless: {
      true: {
        borderColor: "[transparent]",
        borderRadius: "[0]",
        _hover: { borderColor: "[transparent]" },
        _focusWithin: {
          borderColor: "[transparent]",
          boxShadow: "[none]",
        },
      },
    },
  },
});

// Shown while the module loads and while the native editor mounts.
// Dimmed, so it reads as a wait and not as content; it fills its box
// because Monaco centres whatever it is given.
const loadingStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "2",
  height: "full",
  width: "full",
  color: "fg.muted",
  bg: "bg.subtle",
  textStyle: "base",
  opacity: "[0.3]",
});

// Inline editors left-align the label where the text will land, so it does
// not jump from the centre when the editor mounts.
const singleLineLoadingStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-start",
  height: "full",
  width: "full",
  paddingLeft: "[12px]",
  color: "neutral.s80",
  textStyle: "sm",
  opacity: "[0.3]",
});

// The element Monaco mounts in, as the part of the column that is left.
const multiLineWrapperProps = {
  className: css({ flex: "1", minHeight: "[0]" }),
};

const placeholderStyle = css({
  position: "absolute",
  top: "[6px]",
  left: "[12px]",
  fontSize: "xs",
  fontFamily: "['HASH Mono', 'JetBrains Mono Variable', monospace]",
  fontStretch: "[90%]",
  color: "neutral.s80",
  pointerEvents: "none",
  zIndex: "[1]",
  lineHeight: "[16px]",
});

// -- Props --------------------------------------------------------------------

export type CodeEditorProps = Omit<
  EditorProps,
  "theme" | "keepCurrentModel"
> & {
  tooltip?: string;
  /** Render as a single-line expression input */
  singleLine?: boolean;
  /** Placeholder text shown while the editor is empty. */
  placeholder?: string;
  /** Called when Enter is pressed (only used in singleLine mode) */
  onSubmit?: () => void;
  /** Leave the editor on Escape after dismissing any completion popup. */
  onEscape?: () => void;
  /** Called when the editor gains focus */
  onEditorFocus?: () => void;
  /** Called when the editor loses focus */
  onEditorBlur?: () => void;
  /** Show error styling (red border) */
  hasError?: boolean;
  /**
   * Drop the single-line container's own border, radius, and focus ring, for
   * hosts that draw the frame themselves (the ad-hoc form's editor slab).
   */
  frameless?: boolean;
  /**
   * Where the caret lands on mount: "end" puts it after the content (typing
   * continues), "all" selects the whole content (typing replaces). Omitted,
   * the caret is only positioned when the reused per-path model needed a
   * value sync.
   */
  mountSelection?: "all" | "end";
  /**
   * Who writes this code from a request in words, and what the code is.
   * With it, a multi-line editor with a `path` shows a request line above
   * the code when code navigation opens that path with `prompt`.
   */
  assistant?: CodeAssistant;
};

// -- Inner component ----------------------------------------------------------

const CodeEditorInner: React.FC<
  CodeEditorProps & { environment: MonacoContextValue }
> = ({
  environment,
  options,
  onEditorFocus,
  onEditorBlur,
  onMount,
  singleLine = false,
  placeholder,
  onSubmit,
  onEscape,
  value,
  onChange,
  mountSelection,
  path,
  assistant,
  ...props
}) => {
  const { Editor } = environment;
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  // While the editor has focus its model is the source of truth: the wrapper
  // must not echo the (possibly one-keystroke-stale) controlled value back
  // into the model mid-typing — that reset teleports the cursor to the end.
  // Withholding `value` makes @monaco-editor/react skip its sync; the prop
  // resumes syncing external changes once focus leaves.
  const [editorFocused, setEditorFocused] = useState(false);
  // The editor Monaco last mounted: a new one each time an `Activity` shows
  // this again. Until the first, Monaco's `loading` label sits where the
  // placeholder would, so the placeholder waits for it.
  const [mountedEditor, setMountedEditor] =
    useState<editor.IStandaloneCodeEditor | null>(null);

  useEffect(() => {
    if (!onEscape) {
      return;
    }
    // Drawer dismissal listens at document capture; handle editor Escape first.
    const handleEscape = (event: KeyboardEvent) => {
      const instance = editorRef.current;
      const editorNode = instance?.getDomNode();
      if (
        event.key !== "Escape" ||
        !instance ||
        !(event.target instanceof Node) ||
        !editorNode?.contains(event.target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (
        editorNode.querySelector(
          ".suggest-widget.visible, .parameter-hints-widget.visible",
        )
      ) {
        instance.trigger("keyboard", "hideSuggestWidget", {});
        instance.trigger("keyboard", "closeParameterHints", {});
      } else {
        onEscape();
      }
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [onEscape]);

  const handleMount = (
    editorInstance: editor.IStandaloneCodeEditor,
    monacoInstance: Monaco,
  ) => {
    editorRef.current = editorInstance;
    releaseReplacedModels(editorInstance);
    setEditorFocused(false);
    setMountedEditor(editorInstance);

    // With a `path`, @monaco-editor/react reuses the existing model and
    // ignores `value` — a reopened editor would show the model's stale text
    // instead of the committed (possibly re-formatted) value. Sync once on
    // mount; while focused the model stays authoritative (see below).
    const mountedModel = editorInstance.getModel();
    const synced =
      value !== undefined &&
      mountedModel !== null &&
      mountedModel.getValue() !== value;
    if (synced) {
      mountedModel.setValue(value);
    }
    // A fresh model mounts with the caret at the start; a reused one keeps
    // its stale position. `mountSelection` makes the landing explicit —
    // otherwise a synced model still gets the caret moved to the end so a
    // type-to-overwrite character keeps typing where it left off.
    if (mountedModel && (mountSelection !== undefined || synced)) {
      if (mountSelection === "all") {
        editorInstance.setSelection(mountedModel.getFullModelRange());
      } else {
        const lastLine = mountedModel.getLineCount();
        editorInstance.setPosition({
          lineNumber: lastLine,
          column: mountedModel.getLineMaxColumn(lastLine),
        });
      }
    }

    if (singleLine) {
      // Reactively strip newlines — this handles Enter key, paste, and any
      // other source of newlines without blocking Enter from being used by
      // the suggest widget to accept completions. Removed, not replaced
      // with spaces: Enter-to-validate must not edit the text under the
      // cursor.
      editorInstance.onDidChangeModelContent(() => {
        const model = editorInstance.getModel();
        if (model && model.getLineCount() > 1) {
          const fullText = model.getValue();
          const flat = fullText.replace(/[\n\r]/g, "");
          model.setValue(flat);
          const endCol = model.getLineMaxColumn(1);
          editorInstance.setPosition({ lineNumber: 1, column: endCol });
          onSubmit?.();
        }
      });

      // Force vertical scroll to stay at 0 — prevents scrolling when
      // the cursor moves or text is selected past the visible area.
      editorInstance.onDidScrollChange((e) => {
        if (e.scrollTop !== 0) {
          editorInstance.setScrollTop(0);
        }
      });
    }

    editorInstance.onDidFocusEditorText(() => {
      setEditorFocused(true);
      onEditorFocus?.();
    });
    editorInstance.onDidBlurEditorText(() => {
      setEditorFocused(false);
      onEditorBlur?.();
    });

    onMount?.(editorInstance, monacoInstance);
  };

  // Monaco retains its first onMount callback across Activity reactivation.
  // Read the current committed props when it recreates the native editor.
  const handleMountRef = useRef(handleMount);
  useLayoutEffect(() => {
    handleMountRef.current = handleMount;
  });

  const editorOptions: EditorProps["options"] = singleLine
    ? {
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily: CODE_FONT_FAMILY,
        fontLigatures: CODE_FONT_FEATURES,
        fontVariations: CODE_FONT_VARIATIONS,
        fontSize: 12,
        lineHeight: SINGLE_LINE_HEIGHT,
        lineNumbers: "off",
        folding: false,
        glyphMargin: false,
        lineDecorationsWidth: 8,
        lineNumbersMinChars: 0,
        padding: {
          top: SINGLE_LINE_PADDING_Y,
          bottom: SINGLE_LINE_PADDING_Y,
        },
        fixedOverflowWidgets: true,
        scrollbar: {
          vertical: "hidden",
          horizontal: "hidden",
          handleMouseWheel: false,
          alwaysConsumeMouseWheel: false,
        },
        scrollBeyondLastColumn: 0,
        overviewRulerLanes: 0,
        overviewRulerBorder: false,
        hideCursorInOverviewRuler: true,
        wordWrap: "off",
        renderLineHighlight: "none",
        contextmenu: false,
        suggest: { showStatusBar: false },
        // The textarea input path: EditContext lets macOS smart punctuation
        // rewrite code (double-space becomes a period).
        editContext: false,
        ...options,
        tabFocusMode: true,
      }
    : {
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily: CODE_FONT_FAMILY,
        fontLigatures: CODE_FONT_FEATURES,
        fontVariations: CODE_FONT_VARIATIONS,
        fontSize: 12,
        lineNumbers: "off",
        folding: true,
        glyphMargin: false,
        lineDecorationsWidth: 0,
        lineNumbersMinChars: 3,
        padding: { top: 8, bottom: 8 },
        fixedOverflowWidgets: true,
        editContext: false,
        ...options,
      };

  return (
    <>
      {placeholder && !value && mountedEditor && (
        <div className={placeholderStyle}>{placeholder}</div>
      )}
      {path !== undefined && (
        <FocusOnRequest path={path} editorInstance={mountedEditor} />
      )}
      {assistant &&
        path !== undefined &&
        !singleLine &&
        options?.readOnly !== true && (
          <AssistantPrompt
            path={path}
            editorInstance={mountedEditor}
            assistant={assistant}
          />
        )}
      <Editor
        theme="petrinaut-light"
        saveViewState={false}
        path={path}
        height={singleLine ? SINGLE_LINE_TOTAL_HEIGHT : "100%"}
        wrapperProps={singleLine ? undefined : multiLineWrapperProps}
        options={editorOptions}
        onMount={(editorInstance, monacoInstance) =>
          handleMountRef.current(editorInstance, monacoInstance)
        }
        value={editorFocused ? undefined : value}
        onChange={onChange}
        {...props}
      />
    </>
  );
};

// -- Outer component ----------------------------------------------------------

export const CodeEditor: React.FC<CodeEditorProps> = ({
  tooltip,
  options,
  height,
  singleLine = false,
  hasError = false,
  frameless = false,
  ...props
}) => {
  const promise = use(MonacoContext);
  const [loaded, setLoaded] = useState<{
    promise: Promise<MonacoContextValue>;
    environment?: MonacoContextValue;
    error?: unknown;
  } | null>(null);
  useEffect(() => {
    let active = true;
    void promise.then(
      (environment) => {
        if (active) setLoaded({ promise, environment });
      },
      (error: unknown) => {
        if (active) setLoaded({ promise, error });
      },
    );
    return () => {
      active = false;
    };
  }, [promise]);
  const environment =
    loaded?.promise === promise ? loaded.environment : undefined;
  if (loaded?.promise === promise && "error" in loaded) throw loaded.error;

  const isReadOnly = options?.readOnly === true;

  const containerClass = singleLine
    ? singleLineContainerStyle({ isReadOnly, hasError, frameless })
    : multiLineContainerStyle({ isReadOnly, hasError });

  const fallback = singleLine ? (
    <div className={singleLineLoadingStyle}>Loading...</div>
  ) : (
    <div className={loadingStyle}>Loading editor...</div>
  );

  const editorElement = (
    <div className={containerClass} style={singleLine ? undefined : { height }}>
      {environment ? (
        <CodeEditorInner
          environment={environment}
          options={options}
          height={height}
          singleLine={singleLine}
          loading={fallback}
          {...props}
        />
      ) : (
        fallback
      )}
    </div>
  );

  if (tooltip) {
    return (
      <Tooltip
        content={tooltip}
        className={css({ flex: "1", display: "block" })}
      >
        {editorElement}
      </Tooltip>
    );
  }

  return editorElement;
};
