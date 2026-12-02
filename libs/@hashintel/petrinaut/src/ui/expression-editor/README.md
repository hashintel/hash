---
layer: ui.expression-editor
role: A text field for a metric or a constraint in either style of the expression language, where names of the model show as chips and function calls as lightly coloured nodes, with completion, an argument hint, lint marks and a row for the value or the first error
---

# The expression editor

A prototype of a code input that is not Monaco. `ExpressionEditor` is a short text in the [expression language](layer:core.expression), in one of its two styles: a formula, written the way a spreadsheet formula is, or the fluent style, which writes what works on a list as a method of it. A place, a parameter or a metric the model has is drawn as a chip, and so is a value the expression names with `let` and an attribute of a token. A function call is drawn as a node. The text is the value: a chip is a drawing over a name, and deleting or retyping the name removes or forms it again.

## Interface

`expression-editor.tsx` exports `ExpressionEditor`. It takes the text, the style it is written in, the model the text reads with the value each name has now, and a target: a metric, or a constraint. It reports the text on every edit, not on a text it is given, and owns no document state. It also takes a `design`, which is the one of the editor where none is given.

`metric-editor.stories.tsx` and `constraint-editor.stories.tsx` show the editor of a formula beside the model it reads, and `fluent-editor.stories.tsx` the editor of the fluent style. Each story also shows the text as the other style writes it. The constraint stories compute a sample run from that model, so a constraint that reads a run has one to be judged on.

`expression-field.tsx` exports what the editor mounts. `ExpressionField` is the field in the version the user settings name, with the props of `ExpressionEditor`; `ExpressionFieldSwitches` is the menu that chooses the version and the switch between the two styles, for the label row of a field. `use-net-expression-model.ts` gives the model of the open net with the values of the initial marking, `use-expression-assistant.ts` the assistant the settings' key gives, and `metric-expression-text.ts` the expression a metric's code holds in the style a field shows.

## In the editor

A metric and a constraint are written in this field: in the properties panel, and for a metric in the drawer of the Simulate view too. The field has four versions, chosen by the `expressionField` setting: the first one, and the three prototypes below. The setting is one choice for the whole editor, so the versions are compared on the same model.

- **A metric keeps its expression in its code**, as Core's `metricCodesAfterEdit` writes it: an edit rewrites the body of the metric and of each metric that reads it.
- **A constraint keeps its text and its style.** Choosing the other style rewrites the text in it.
- **A metric written in TypeScript is shown and not edited.** Its panel shows the code read-only, and it can still be deleted.
- **Version C writes only.** A read-only field shows the text in the first version, and C has no button for the assistant.

## Prototypes of the field

Three prototypes of a cleaner field are in `prototypes.stories.tsx`, each on its own and side by side with the first version of the field, which is the one described under Rules. A and B are the same `ExpressionEditor` given another `design`: what frames a call, how a long text takes several lines, and how the field leaves its text. C is a component of its own.

| Prototype                       | A long text                                                                 | A frame                                  | Edited as                |
| ------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------- | ------------------------ |
| A, `designs/inline.ts`          | Wraps after a comma or an operator of a call too long for the line          | One box on the text, closed on each line | Text                     |
| B, `designs/block.ts`           | Is laid out by `layoutExpression` of Core, with the line breaks in the text | A box drawn behind the lines of its call | Text                     |
| C, `slot-expression-editor.tsx` | Wraps as boxes: a call is a box of boxes                                    | A box that holds its arguments           | The tree, a node at once |

What A and B share is in `designs/`:

- **One font.** `refined.ts` gives text, chips and names one family at one size, with digits of one width and no ligature. `--expression-font` sets the family, and the body font is used where it is not set.
- **A selection the field draws.** The selection is one band over text, chips and frames, drawn above them and multiplied in, and the caret is drawn too. The browser's own selection paints each chip and each piece of a frame apart, and its caret hides beside a chip.
- **Editing by the node.** `structure.ts` binds Alt with the up arrow to grow the selection to the node around it and Alt with the down arrow to go back, Tab and Shift with Tab to step between arguments, and Backspace on a parenthesis of a call to select the call. A double click on the name of a function selects its call.
- **Named slots.** `placeholders.ts` draws each argument a call still lacks as a slot with the name of its parameter. A slot is a drawing: typing where it stands replaces it.

**A breaks where the tree says.** Every space of a line holds the text around it together, except those marked as breaks: after the opening parenthesis and each comma of a call too long to hold on one line, and after the operator of such an operation. The field measures how many characters its line holds, so a narrower field breaks deeper calls. A chip, the two halves of a pill and a short call never split. A run with no break in it that is wider than the field scrolls.

**B stores its layout.** The line breaks and the steps in are characters of the text, so the value of the field depends on how wide it was when it was laid out. The field lays the text out when it is left, when it is resized while nobody types in it, and while typing as soon as a line runs past it. The edits are one per gap that differs, so the caret and the history of the field are carried through them.

**C keeps the text as the value.** The tree is drawn from the text, and every edit of the tree is an edit of the text in `slot-expression-editor/operations.ts`: removing a node, opening an argument, writing an operator. The node being written is a small field that holds the whole text and shows that node alone, so its completion, its chips and its checks are those of the whole expression at that place. While it is written the tree around it stays as it was when it opened. Enter goes on to the next place a value is missing.

**Every field undoes and redoes.** The text fields keep the history of CodeMirror. In B the edits that only lay the text out are not steps of it, so undo and redo go through them to what was typed. C keeps a history of its own in `slot-expression-editor/history.ts`: removing a node, a fix, and a slot that was written are one step each, however much was typed in the slot. Inside a slot undo takes back what was typed there, and with nothing left it gives the slot up.

## Rules

**The text is the value.** Chips, marks, the hint and the result row are all computed from the text, the model and the target by `analyzeExpression` of Core. Nothing else is stored.

**A name being typed is not judged.** The name the caret has just written is neither drawn as a chip nor marked as an error, and the row under the field raises an error only after a pause and once the caret has left the name it is about. A name a deletion has just shortened counts as one being typed. A valid text clears the error at once.

**Unfinished is a state of writing.** A text that more typing can make valid shows what is expected next, in grey, while the field has the keyboard. Once the field is left the same text is an error.

**An error is drawn where it is.** The stretch of text in error takes a wavy red line. A chip is a box and no line of the text reaches it, so a chip in that stretch draws the line itself, and a chip that is the whole error also turns red.

**A call is a node.** Opening a function draws its name, its arguments and its closing parenthesis in one frame, in the colour of its kind: one for arithmetic, one for conditions, one for what works on a list of tokens, one for what reads a run. A call inside another sits in a lower frame. A method is a node from its dot, beside the list it is called on, so a chain of methods reads as frames in a row. The node is drawn over the text and stores nothing.

**Colour is a wash, never a fill.** A frame is its hue at a few percent with a line a little stronger, and its name is written in the dark tone of that hue, mixed towards the colour of the text. A chip is tinted the same way in the colour of what it names, with a small mark: a blue dot for a place, a purple diamond for a parameter, a green dash for a metric. Keywords and numbers are neutral, and red is for errors only. Hues at full strength behind one line of text read as decoration, and four of them at once hide the text. The strengths are the percentages in `chipColors` and `nodeColors`.

**The dot of an attribute is in its chip.** `.wait` is one chip: the dot is drawn as a round dot at the centre of the curve the chip starts with, and the caret steps over the dot and the name as one. A dot with a space before the name stays text.

**`.count` is half of the pill of its list.** Where `.count` is written straight after a name drawn as a chip, the chip ends square and `.count` is the second half of the same pill, with one line between the two and its dot drawn as the dot of an attribute is. It stays text: the caret goes into it, and deleting a letter of it gives the chip its round end back. `.count` after a call is plain text after the frame. The mark of `.count` is registered ahead of the nodes, which makes it the inner one: a half that wrapped a piece of a frame would break the frame in two.

**A chip is lower than every frame.** A chip that reached the edge of the frame it is in would paint over the line of that frame. The lowest frame is one pixel taller than a chip on each side, and frames stop getting lower at that depth.

**A named value shows what it is.** Each `let` an expression opens with shows its value at the end of its line, on the values of the model: a number, or how many tokens a list holds.

**Completion follows the place.** After a dot it lists what the thing before the dot has and nothing else: the attributes of a token, or `count` and, in the fluent style, the methods of a list. A method is completed with its parentheses and the caret where what it computes per token goes. Inside the argument a function computes per token, the attributes of the token come first, written whole as `.name`. A typed word matches the names it starts a word of, not any name that holds its letters.

**The hint and the list each have a side.** The argument hint stands above the line of the call and the completion list opens below the caret. While the text is typed or the list is open the hint is its signature alone, on one line. It adds what the function does on arriving in a call: after picking the function from the list, or moving the caret into it. Where there is no room above, the hint goes under the result row, and it hides while the list is open on the side it is on.

**The field can be asked in words.** Given an assistant, the field shows a button at its end that turns it into a request: one line of words, with the expression it holds below. Enter gives the request and the expression to `assistExpression` of Core. While it runs the row says which attempt failed the check and why. The expression that passes replaces the text as one edit, so undo brings the old text back. One that never passes, or a request the assistant says cannot be written, changes nothing and says so. Enter with no words asks for a fix of an expression that does not check. Esc goes back to the text.

**The assistant is given, not built in.** `ExpressionEditor` takes who writes as a prop: a function that reaches a model, or the reason there is none. `expression-editor/assistant.ts` has the one this prototype uses, Claude Opus through the Anthropic API, called from the page with a key the user gives. It loads the SDK on the first request.

**Leaving the field formats the text.** A text that parses and was edited in the field is rewritten with its spaces set and its functions in capitals, as a spreadsheet does on Enter. A field only looked at changes nothing.

**The field is built on CodeMirror.** `expression-editor/extensions.ts` lists its extensions, with those of the design where the frames go. `state.ts` holds the model and target, the analysis and the name being typed; `decorations.ts` the chips as atomic ranges, the function nodes and the marks; `completion.ts` the completion source and the argument hint; `theme.ts` the look.
