import { createContext } from "react";

import type { Hole, Span } from "./operations";
import type {
  ExpressionAnalysis,
  ExpressionDiagnostic,
  ExpressionNode,
} from "@hashintel/petrinaut-core";

/** What every node of the slot editor draws from: the tree, what is selected in it and what it can ask for. */
export type SlotTree = {
  text: string;
  analysis: ExpressionAnalysis;
  holes: readonly Hole[];
  /** The errors to draw, as the field draws them: none while their text is typed. */
  errors: readonly ExpressionDiagnostic[];
  selected: ExpressionNode | null;
  /** The stretch of the text being written, and the field that writes it. */
  editing: Span | null;
  editor: React.ReactNode;
  onSelect: (node: ExpressionNode) => void;
  onEdit: (node: ExpressionNode) => void;
  onFill: (hole: Hole) => void;
};

export const SlotTreeContext = createContext<SlotTree | null>(null);
