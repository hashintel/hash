import { use } from "react";

import { ActiveNetContext } from "../../../../../react/document/active-net-context";
import { useIsReadOnly } from "../../../../../react/editing/use-is-read-only";
import { usePluginAssistantEdit } from "../../../../plugins/plugin-assistant";

import type { CodeAssistant } from "../../../../monaco/code-assistant";

const firing =
  "`input` holds each input place of the transition under the name of the place, as the list of the tokens of that place. A token is an object with the attributes of the type of its place. `input.PlaceName.count` is how many tokens the place holds, for a place with a type and for one without. `parameters` holds the parameters of the net by name.";

/** What each kind of code is given and what it returns, as the assistant is told. */
const contracts = {
  predicate: `This code says when a transition may fire, once its input places hold the tokens it takes. ${firing} The code returns a boolean: true where the transition may fire.`,
  rate: `This code gives the rate at which a transition fires, once its input places hold the tokens it takes. ${firing} The code returns a number, the average number of firings per second: 0 where the transition cannot fire, and \`Infinity\` where it fires at once.`,
  kernel: `This code gives the tokens a transition puts in its output places when it fires. ${firing} The code returns an object with one key per output place, the name of the place, that holds the list of the tokens to put there. A token is an object with a value for each attribute of the type of its place.`,
  dynamics:
    "This code is a differential equation over the tokens of a place. It runs once per token, or once per combination of tokens where the equation couples several. `token`, or the tuple `tokens`, holds the attributes of the type of the place, and `parameters` holds the parameters of the net by name. The code returns the derivative with respect to time of the real-valued attributes: one object for one token, and one object per token for several.",
  visualizer:
    "This code draws the tokens of a place. It is JavaScript with JSX. `tokens` is the list of the tokens of the place, each an object with the attributes of the type of the place. `parameters` holds the parameters of the net by name, and `width` and `height` are the size of the area to draw in. The code returns one element, `<Visualizer.Svg>`, with SVG elements inside.",
} satisfies Record<string, string>;

/** A kind of code the properties panel edits. */
export type CodeKind = keyof typeof contracts;

/**
 * What the assistant is told before a request about the code of a net: what
 * code it is, what this kind is given and returns, the text the editor itself
 * starts this code from, and how to answer.
 */
export const codeGuidance = (kind: CodeKind, template: string): string =>
  [
    "You write code for Petrinaut, an editor of Petri nets. The code is the body of a function: statements that end by returning a value. There is no function declaration around it, no `import` and no `export`.",
    `## What the code is\n\n${contracts[kind]}`,
    `## A text that checks\n\nThe editor starts this code from the text below. It passes the check, and it has the names that exist here.\n\n${template}`,
    "## Your answer\n\nAnswer with the code and nothing around it: no Markdown fence, and no explanation beyond the comments that belong in the code. Add a note of one short sentence on what the code does. Where a part of the code is selected, answer with what replaces that part only: the rest stays as it is. Each text you write is type-checked by the editor against the net, and you are told what the check says until it passes. Where the request cannot be written as this code, write no code and say why in the note. Keep to the request: where code is already there and the request changes one thing, change that thing only.",
  ].join("\n\n");

/**
 * Who writes the code of a section from a request in words: the assistant
 * the editor shows, where it can, with what it is told of this code.
 * Undefined where no assistant can, and the section then offers no request.
 */
/**
 * The `edit` of the plugin's assistant, where a code section offers a
 * request for it: the document can be edited, and the code is of the net
 * itself. The editor has no check for the code of a component, so nothing
 * could say whether a text written for it passes.
 */
export const useCodeAssistantEdit = (): CodeAssistant["edit"] | undefined => {
  const edit = usePluginAssistantEdit();
  const readOnly = useIsReadOnly();
  const { activeComponentId } = use(ActiveNetContext);
  return readOnly || activeComponentId !== null ? undefined : edit;
};

export const useCodeAssistant = ({
  kind,
  label,
  template,
}: {
  kind: CodeKind;
  /** What the code is, as the request names it: `Firing rate of "Infect"`. */
  label: string;
  /** Gives the text the section loads as the default of this code. Called only where an assistant can write. */
  template: () => string;
}): CodeAssistant | undefined => {
  const edit = useCodeAssistantEdit();
  return edit && { edit, label, guidance: codeGuidance(kind, template()) };
};
