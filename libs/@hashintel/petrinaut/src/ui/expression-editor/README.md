---
layer: ui.expression-editor
role: A text field for a metric or a constraint in the expression language, where names of the model show as chips and function calls as lightly coloured nodes, with completion, an argument hint, lint marks and a row for the value or the first error
---

# The expression editor

`ExpressionEditor` is a code input that is not Monaco: a short text in the [expression language](layer:core.expression), written the way a spreadsheet formula is. A place, a parameter or a metric the model has is drawn as a chip, and so is an attribute of a token. A function call is drawn as a node. The text is the value: a chip is a drawing over a name, and deleting or retyping the name removes or forms it again.

## Interface

`expression-editor.tsx` exports `ExpressionEditor`. It takes the text, the model the text reads with the value each name has now, and a target: a metric, or a constraint. It reports the text on every edit, not on a text it is given, and owns no document state.

`metric-editor.stories.tsx` and `constraint-editor.stories.tsx` show the editor beside the model it reads, with what the text becomes. `story-playground.tsx` is the page they share and `story-presets.ts` the models they open with.

`use-net-expression-model.ts` gives the model of the open net with the values of the initial marking, and `use-expression-assistant.ts` the `edit` of the running plugin that writes text as the field's assistant, or none where no plugin does. `assistant.ts` exports `ExpressionAssistant`, the type of the `assistant` prop.

## In the editor

A metric and a constraint are written in this field: in the properties panel, and for a metric in the drawer of the Simulate view too.

- **A metric keeps its expression in its `expression` field**: an edit writes the text, and Core lowers the body it compiles from when the net is compiled.
- **A constraint keeps its text.** The document holds the condition as it is written.
- **A metric written in TypeScript is shown and not edited.** Its panel shows the code read-only, and it can still be deleted.

## Rules

**The text is the value.** Chips, marks, the hint and the result row are all computed from the text, the model and the target by `analyzeExpression` of Core. Nothing else is stored.

**A name being typed is not judged.** The name the caret has just written is neither drawn as a chip nor marked as an error, and the row under the field raises an error only after a pause and once the caret has left the name it is about. A name a deletion has just shortened counts as one being typed, and so does a quoted name written before the quote that closes it, which the field writes with the opening one. A name the caret stands in is drawn as text: a chip is one step of the caret, and one drawn around the caret would leave Backspace taking every letter before it. A valid text clears the error at once.

**Unfinished is a state of writing.** A text that more typing can make valid shows what is expected next, in grey, while the field has the keyboard. Once the field is left the same text is an error.

**An error is drawn where it is.** The stretch of text in error takes a wavy red line. A chip is a box and no line of the text reaches it, so a chip in that stretch draws the line itself, and a chip that is the whole error also turns red.

**A call is a node.** Opening a function draws its name, its arguments and its closing parenthesis in one frame, in the colour of its kind: one for arithmetic, one for conditions, one for what works on a list of tokens, one for what reads a run. A call inside another sits in a lower frame. The node is drawn over the text and stores nothing.

**Colour is a wash, never a fill.** A frame is its hue at a few percent with a line a little stronger, and its name is written in the dark tone of that hue, mixed towards the colour of the text. A chip is tinted the same way in the colour of what it names, with a small mark: a blue dot for a place, a purple diamond for a parameter, a green dash for a metric. Keywords and numbers are neutral, and red is for errors only. Hues at full strength behind one line of text read as decoration, and four of them at once hide the text. The strengths are the percentages in `chipColors` and `nodeColors`.

**The dot of an attribute is in its chip.** `.wait` is one chip: the dot is drawn as a round dot at the centre of the curve the chip starts with, and the caret steps over the dot and the name as one. A dot with a space before the name stays text.

**`.count` is half of the pill of its list.** Where `.count` is written straight after a name drawn as a chip, the chip ends square and `.count` is the second half of the same pill, with one line between the two and its dot drawn as the dot of an attribute is. It stays text: the caret goes into it, and deleting a letter of it gives the chip its round end back. `.count` after a call is plain text after the frame. The mark of `.count` is registered ahead of the nodes, which makes it the inner one: a half that wrapped a piece of a frame would break the frame in two.

**A chip is lower than every frame.** A chip that reached the edge of the frame it is in would paint over the line of that frame. The lowest frame is one pixel taller than a chip on each side, and frames stop getting lower at that depth.

**Completion follows the place.** After a dot it lists what the thing before the dot has and nothing else: the attributes of a token, or `count` for a list. Inside the argument a function computes per token, the attributes of the token come first, written whole as `.name`. A typed word matches the names it starts a word of, not any name that holds its letters. Between quotes nothing is listed: a name of several words is found by its first letters, and the list writes its quotes. A function taken from the list opens its parenthesis, or the bracket of its window, as a typed one opens: closed where nothing stands in the way, by a closing one that typing it steps over.

**The hint and the list each have a side.** The argument hint stands above the line of the call and the completion list opens below the caret. While the text is typed or the list is open the hint is its signature alone, on one line. It adds what the function does on arriving in a call: after picking the function from the list, or moving the caret into it. Where there is no room above, the hint goes under the result row, and it hides while the list is open on the side it is on.

**The field can be asked in words.** Given an assistant, the field shows a button at its end that turns it into a request: one line of words, with the expression it holds below. Enter gives the request, the expression and the check of the field to the assistant. While it runs the row says which text the assistant had checked failed and why. The expression it answers replaces the text as one edit, so undo brings the old text back: formatted where it checks, and marked as a typed one is where it does not. A request the assistant says cannot be written changes nothing and says so. An expression that comes back after the owner gave the field another text is refused. Enter with no words asks for a fix of an expression that does not check. Esc goes back to the text.

**The assistant is given, not built in.** `ExpressionEditor` takes who writes as a prop: the `edit` of a [plugin](layer:ui.plugins) that writes text, with the name of what the expression belongs to. Without it the field shows no button. The editor has no model and no key of its own: the request bar sends one `TextEditRequest` with Core's instructions as its guidance and `expressionProblems` of Core as its check.

**Leaving the field formats the text.** A text that checks and was edited in the field is rewritten with its spaces set and its functions in capitals, as a spreadsheet does on Enter. A field only looked at changes nothing, and a text the owner gives counts as one nobody edited, whatever was typed before it.

**The undo of the field is its own.** It undoes what was written in the field, the format on leaving included. A text the owner gives in place of the one the field holds, as the undo of the document does, empties it: its steps were made on a text that is gone.

**The field is built on CodeMirror.** One editor lives for as long as the field is mounted. The text, the model with the target, and the settings of the owner each reach it through an effect of their own, so a field that turns read-only keeps its undo. `expression-editor/extensions.ts` lists its extensions. `state.ts` holds the model and target, the analysis and the name being typed; `decorations.ts` the chips as atomic ranges, the function nodes and the marks; `completion.ts` the completion source and the argument hint; `theme.ts` the look.
