import {
  analyzeExpression,
  type ExpressionAnalysis,
} from "@hashintel/petrinaut-core";

import type { EditorContext } from "../state";
import type { ChangeSpec } from "@codemirror/state";

/**
 * The edits that turn a text into the same expression written otherwise:
 * one per token that is spelled otherwise and one per gap between two
 * tokens that differs. The caret and the history of the field are carried
 * through such edits, as they are not through one that replaces the text.
 * One edit of the whole text where the two do not read as the same tokens.
 */
export const reformatChanges = (
  text: string,
  analysis: ExpressionAnalysis,
  written: string,
  { model, target, dialect }: EditorContext,
): ChangeSpec[] => {
  const before = analysis.tokens;
  const after = analyzeExpression(written, model, target, dialect).tokens;
  if (before.length !== after.length) {
    return [{ from: 0, to: text.length, insert: written }];
  }
  const changes: ChangeSpec[] = [];
  let textAt = 0;
  let writtenAt = 0;
  const replace = (to: number, writtenTo: number) => {
    const insert = written.slice(writtenAt, writtenTo);
    if (text.slice(textAt, to) !== insert) {
      changes.push({ from: textAt, to, insert });
    }
    textAt = to;
    writtenAt = writtenTo;
  };
  before.forEach((token, index) => {
    const other = after[index]!;
    replace(token.from, other.from);
    replace(token.to, other.to);
  });
  replace(text.length, written.length);
  return changes;
};
