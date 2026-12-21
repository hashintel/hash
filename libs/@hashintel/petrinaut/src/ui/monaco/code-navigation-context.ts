import { createContext, use } from "react";

import type { SelectionItem } from "@hashintel/petrinaut-core";

export type CodeEntry = {
  path: string;
  label: string;
  selection: SelectionItem;
  panel: string;
  section: string;
};

/** A place in a piece of code, counted from zero as the language server does. */
export type CodePosition = { line: number; character: number };

export type CodeNavigation = {
  enabled: boolean;
  entries: CodeEntry[];
  /**
   * Opens the section that holds the code at `path`. With `maximize` the
   * section fills its panel and the editor takes focus. With a `position` the
   * editor takes focus too, with its caret there and that line in view.
   *
   * With `prompt` the editor shows its request line for the assistant, where
   * it has one.
   *
   * False when there is no such code to open.
   */
  open: (
    path: string,
    options?: { maximize?: boolean; position?: CodePosition; prompt?: boolean },
  ) => boolean;
  /** The code whose editor is to take focus, until that editor acknowledges it. */
  focusRequest: { path: string; position?: CodePosition } | null;
  acknowledgeFocus: (path: string) => void;
  /** The code whose editor shows its request line for the assistant: one at a time. */
  promptPath: string | null;
  /** Takes the request line away. */
  closePrompt: () => void;
};

export const CodeNavigationContext = createContext<CodeNavigation>({
  enabled: false,
  entries: [],
  open: () => false,
  focusRequest: null,
  acknowledgeFocus: () => {},
  promptPath: null,
  closePrompt: () => {},
});

export const useCodeNavigation = () => use(CodeNavigationContext);
