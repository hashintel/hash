---
layer: core.expression
role: The expression language of metrics and constraints, with its check against the names of a model, and what each kind of expression lowers to
---

# Expressions

An expression is a formula over the names of a model, written the way a spreadsheet formula is: `ROUND(RATIO(Infected, Population) * 100)`. Two things are written in it. A **metric** is an expression that gives a number at one instant. A **constraint** is an expression that gives a condition, at one instant or over a whole run: `ALWAYS[0, 100](Infected < 500)`.

## How a text is read

A text goes through four stages, each in the file of its name. `analyzeExpression` runs them all and answers what each found.

| Stage    | File                                | Gives                                                                                                                            |
| -------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Tokenize | `tokenize.ts`                       | The tokens of the text, each with where it is.                                                                                   |
| Parse    | `parse.ts`                          | The tree of `syntax.ts`, and what does not parse. `format.ts` writes a tree back as text.                                        |
| Check    | `check.ts`, `metric-chains.ts`      | What each name stands for in a model, the type of each part, and what does not fit: a chain of metrics that never ends among it. |
| Lower    | `lower.ts`, `constraint-program.ts` | The body of a metric function, or the program of a constraint.                                                                   |

## Where it is used

- A metric keeps its expression in its `expression` field, and reaches the simulator through the TypeScript body the expression lowers to.
- A constraint is kept in the model as its text, in `SDCPN.constraints`. The net-wide check reports what does not check in it.
- `compileHirArtifacts` compiles the atoms of a constraint, and a single run judges it through the [constraint monitor](layer:core.simulation.constraint-monitor).
- `evaluateExpression` computes a text on the values of one instant. The editor's expression field uses it for the value it shows under a text.

## Grammar

```text
expression  = conjunction { "or" conjunction }
conjunction = negation { "and" negation }
negation    = "not" negation | comparison
comparison  = sum [ ( "<" | "<=" | ">" | ">=" | "=" | "<>" ) sum ]
sum         = product { ( "+" | "-" ) product }
product     = unary { ( "*" | "/" ) unary }
unary       = "-" unary | power
power       = postfix [ "^" unary ]
postfix     = primary { "." word }
primary     = number | "true" | "false" | text | name | call | path
            | "!" postfix | "(" expression ")"
call        = word [ window ] "(" arguments ")"
window      = "[" number "," number "]"
arguments   = [ expression { "," expression } ]
path        = "." word
name        = word | '"' any text without a quote '"'
text        = "'" any text, a single quote in it written twice "'"
word        = letter or "_", then letters, digits and "_"
number      = digits [ "." digits ] [ "e" [ "+" | "-" ] digits ]
```

- A word followed by `(` or `[` is a call. The words `and`, `or`, `not`, `true` and `false` are read in any case, and so are function names. A place called `Not` is written `"Not"`.
- A time window is written in square brackets between the name of `ALWAYS` or `EVENTUALLY` and its parenthesis: `ALWAYS[0, 10](Queue <= 5)`. Its bounds are two numbers written out, times counted from the instant the condition is judged at. Without a window the function reads the rest of the run. Square brackets are written for nothing else: a hint marks an argument that can be left out with `?`. A window given as two more arguments, `ALWAYS(Queue <= 5, 0, 10)`, is an error that carries the rewrite as its fix.
- `==`, `!=`, `&&` and `||` are read as `=`, `<>`, `and` and `or`. `!` is `not` for the one operand after it, as in TypeScript. A text is written back with `NOT`, in parentheses where the word would take more than `!` did: `!open = FALSE` comes back as `(NOT open) = FALSE`.
- A comparison takes one operator. `0 < rate < 10` is an error, and a range is written `0 < rate AND rate < 10`.
- `-a ^ 2` is `-(a ^ 2)`, and `a ^ b ^ c` is `a ^ (b ^ c)`.
- A number is read as a double. One too large for a double, such as `1e999`, is an error.
- A text is written between single quotes, on one line: `'contract'`. A single quote inside it is written twice, `'driver''s seat'`, and it is written back the same way. Double quotes are a name, so the two are never mixed up: `"Served today"` is a place, a parameter or a metric, and `'Served today'` is a text.

The functions are one table, `functions.ts`: each has its parameters, its result and whether it reads a whole run, and where it has one, the form that works on a list. A function that is one call of `Math` is added there alone. Any other is also written where it lowers and where it is computed, in `lower.ts` and `evaluate.ts`, and one that reads a run in `constraint-program.ts`.

## Types

Every part of an expression is one of four things: a number, a condition, a text, or a list of tokens. Arithmetic takes numbers, a comparison takes two numbers and gives a condition, and `and`, `or` and `not` take conditions. `ALWAYS` and `EVENTUALLY` read a whole run: a condition built from one of them does too.

- A metric must be one number that reads one instant. A list of tokens where a number is needed is how many tokens it holds, so a metric that is a list is its count.
- A constraint must be a condition. A number alone is unfinished: a comparison starts with one.
- A text is compared with another text, with `=` or `<>`, and nothing else is done with it: `FILTER(Orders, .kind = 'contract')`. It is an attribute of a token whose element is a string, or is written out. It is put in no order, no function takes or gives one, and neither a parameter nor a metric is one. A name between double quotes that nothing has, beside a text, is reported as a text in the wrong quotes, with the rewrite as its fix.

## Lists of tokens

A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`, `FILTER(Queue, .urgent) * 2`. `.count` after a list says the same, and is the only name a list has after a dot. No single token is reached by its position: a list is filtered or aggregated.

| Written                                          | Gives    |
| ------------------------------------------------ | -------- |
| `list`, `list.count`                             | a number |
| `FILTER(list, condition)`                        | a list   |
| `SUM(list, value)`                               | a number |
| `AVERAGE`, `MIN`, `MAX(list, value, otherwise?)` | a number |

`SUM`, `AVERAGE`, `MIN` and `MAX` also take several numbers, as in `MAX(a, b)`. `RATIO(part, whole, otherwise?)` divides two numbers.

Given a list first, those four are read by the argument after it. Where it reads the token, the call is over the tokens of the list: `MAX(Queue, .wait)`. Where it reads none, every argument is a number and each list is its count: `MAX(Queue, Served)` is the larger of two counts. The check decides, in `checkExpression`, and evaluation and lowering read its answer through `isOverTokens`.

- **The argument after the list is computed per token.** In it `.name` is an attribute of that token. There is no list of numbers: `SUM(Queue, .wait * .priority)` computes the product for each token and adds them up.
- **Nothing to compute from gives 0, or the last argument.** `.count` and `SUM` of an empty list are 0. `AVERAGE`, `MIN` and `MAX` take one more argument for an empty list, and `RATIO` one for a whole of 0. Without it they give 0.
- **A place whose tokens carry no attributes is its count only.** There is nothing to compute per token, so a function on that list is an error.

## Names

A name is looked up among the places, then the parameters, then the metrics. A place stands for the list of its tokens, and a metric for its value. A parameter stands for its value too: a condition where its type is boolean, and a number for any other type. A parameter that is true or false is no number: `open * 2` is an error that names the parameter, and `IF(open, 2, 0)` is a number.

In a net, the name of a place, a parameter, a metric and a token attribute is its `name`. A net gives no two of its places, parameters and metrics one name, so the order of the lookup settles nothing there.

A metric reads another metric by its name. Reading must end: a metric that reads itself, straight or through others, is an error at the name that starts the chain. A metric whose text does not check is an error at the name that reads it. A metric written in TypeScript is read too, and has no value outside a simulation. What it reads is not known here, so a chain that passes through one is found when the net compiles, where both metrics fail to compile.

## What an expression lowers to

**A metric lowers to the body of a metric function**, in TypeScript, on the metric surface the simulator already compiles: the values it names, then `return` and the expression. A metric it reads is written `metrics["Name"]`, which the metric surface resolves, so a body holds no text but its own and nothing downstream knows about expressions. The body goes through `lowerTypeScriptToHir` like any metric: a metric needs no HIR of its own.

**A text lowers to a string of the body.** `.kind = 'contract'` is `$token.kind === "contract"`, which the metric surface compares as it compares the strings of a metric written in TypeScript.

**A function on a list lowers to one loop over its tokens.** The metric surface loops over the tokens of a place with `reduce` and has no filter. A `FILTER` is therefore not lowered where it is written: it is kept as a condition, and written into the loop of the function that ends the list. No list is ever built. `AVERAGE`, `MIN` and `MAX` also read how many tokens the list holds, for the value an empty list gives: the count of a place is read from the state, and the count of a filtered list is a second loop.

**What is read twice is computed once.** `RATIO` reads its whole twice, and `AVERAGE` of a filtered list reads its count twice. Each is a `const` before the `return`: in the callback of the loop whose token it reads, and at the top of the body where it reads none. A loop reads no token but its own, so a loop written inside another is a `const` at the top of the body too, and no loop runs once per token of another. A `const` at the top is computed whichever branch of an `IF` reads it: it reads the state and changes nothing, so the body gives the same number. The names are numbered in the order they are written: the same text on the same model gives the same body, character for character.

**A constraint lowers to a `ConstraintProgram`**: the atoms and the formula over them. An atom is one comparison, kept as the body of a function of the metric surface that returns its margin: above zero where the comparison holds, below zero where it does not, and zero where its two sides are equal. `holdsAtZero` says whether it holds there: `<=`, `>=` and `=` do, and `<`, `>` and `<>` do not. A parameter that is true or false is an atom too, and so is a comparison of two texts. Its margin is 1 where it holds and -1 where it does not, since a run reads a margin as a finite number. The formula is a tree of `not`, `and`, `or`, `always` and `eventually` over atom numbers and the constants `true` and `false`. It reads no state, so it is not HIR: HIR describes what is computed from one frame, and the formula describes what is remembered between frames. `horizon` is how long after an instant the formula still reads, which is what a monitor has to keep.

## Interface

Other blocks import `index.ts`, which lists what the layer gives in the order a text is read:

- **The grammar.** `walkExpression(tree, visit)` visits every node of a tree, and `writeName(name)` writes a name as a text reads it.
- **The check.** An `ExpressionModel` holds the names a text is checked against. `isOverTokens(checked, call)` says whether the check read a call as the form on a list of tokens. `expressionFunctions`, `functionNamed`, `parametersOf` and `signatureOf` describe the functions.
- **Every stage in one call.** `analyzeExpression(text, model, target)` tokenizes, parses, checks and lowers a text. It answers the tokens, the tree, each name with what it stands for, the diagnostics, the type, the formatted text and the lowered form.
- **Values.** `evaluateExpression(tree, checked, values)` computes a tree on the values of one instant. A part that reads a whole run has no value there. `valuesOfModel(model)` gives the values of a model, a metric's computed from its expression. Null where the budget of work runs out first.
- **What a metric is written in.** `metricExpressionOf(metric)` reads the expression of a metric, and `isTypeScriptMetric(metric)` says whether it holds TypeScript from before metrics were expressions. `metricBodiesOf(net)` answers the body each metric of a net is compiled from.
- **The names of a net.** `expressionModelOfNet(net, marking)` gives the model an expression of a net is written against: its places, parameters and metrics, with their values where a marking is given. `renameInExpression(text, model, renames)` writes a text again with the names that changed. A change of name calls it for each metric and constraint, in [the document](layer:core.document).
- **A request in words.** Core asks no model. It gives what whoever asks one needs: `assistInstructions(model, target)` is the language, the functions and the names of the net as a model is told of them, and `expressionProblems(expression, model, target)` is what the check says of an expression, one problem each, in words a model can act on. `canAssist(request, current, model, target)` says whether there is something to ask: words, or an expression with something to fix.

## Rules

**The text is the stored form.** A metric holds its expression as text in `expression`, and no code. A metric of a net written before metrics were expressions holds TypeScript in `code` and no expression: it runs, an expression reads it by its name, and no action writes one.

**A body is derived, never stored.** `metricBodiesOf(net)` lowers each expression against the net it is given, once per net object, so a body cannot outlive a name it reads. The compile of a net, in [the HIR](layer:core.hir), and the net-wide check compile those bodies. A blank expression has the body that returns 0. An expression that does not check has no body: its metric computes nothing until it checks, the compile reports it among its failures, and the rest of the net compiles.

**A model is a snapshot.** Nothing in an `ExpressionModel` changes once it is built: a change of a name, of an expression or of a value is a new model, as `expressionModelOfNet` builds one from a net. The analysis and the value of each metric are computed once for a model object and kept with it, so no metric is analysed twice and nothing kept goes stale. The check that reading ends, in `metric-chains.ts`, walks what a metric reads when a chain through it is first asked for, and each metric once per model object: its cost grows with the metrics reached and the reads between them, however many names are checked after. A chain it reports names ten metrics at most. The places, parameters and metrics of a model are found by name in an index built once per model object. A metric is analysed and computed after the metrics it reads, without a call inside a call, so a long chain of metrics is no deeper a call than a short one.

**Parsing does not stop at an error.** A missing operand becomes a `missing` node and a diagnostic, and the rest of the text is still read. A diagnostic is `incomplete` where more typing can still make the text valid: at the end of the text, before a comma or a closing parenthesis, and in a call that lacks arguments.

**The work a net can ask for is bounded.** The values of one model object share a budget of two million parts read, and one text computed apart has a budget of its own: a function on a list reads its argument once per token, so functions on lists one inside another can ask for more than any text is worth, and such a text has no value. A name nobody has is compared only with names within two letters of its length, in a count that grows with the length of the name. The suggestions of one model object share a budget of five million names looked at and letters compared: past it, a name nobody has is reported without a suggestion. `expressionModelOfNet` lists the attributes of a token type once, for every place of the type.

**A text of more than 250 tokens, or one nested more than 32 levels, is not read.** It has one diagnostic and no tree. The analysis and the compile of a body walk a text by recursion, one level per operator of a chain and a deeper one per level of nesting. A text at both limits compiles in under a third of the call stack at its default size.

**Only a text that checks is formatted.** Formatting sets the spaces and writes the names of functions and the words of a condition in capitals. The order of the text stays as written, and so do its parentheses, with one pair added where `!` was written before an operand of a comparison or of arithmetic: `NOT` alone would take the whole comparison. A text with a diagnostic has no formatted text, so a text in error stays as it was typed.

**What a model writes is checked as what a person types is.** Core holds no model and no key. `expressionProblems` runs `analyzeExpression` with the same model and target as the field, and words each diagnostic: the text it is on, the message, and the fix the editor offers. Whoever reaches a model may ask it again with these until an expression passes. The field checks whatever it is handed either way. The instructions are written from the function table, so a function added there is one the model is told of.

**A text saved today reads the same later.** What is added to the language adds to the function table or to the formula tree, and changes nothing of what a text already writes.

## What is not built

- The share of the runs of an experiment that hold, and the margin as a number for an optimisation. A monitor already gives the margin of one run.
- `UNTIL`, and `=>` as another way to write `not a or b`.
