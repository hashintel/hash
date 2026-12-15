---
layer: core.expression
role: The expression language of metrics and constraints, with its check against the names of a model, and what each kind of expression lowers to
---

# Expressions

An expression is a formula over the names of a model, written the way a spreadsheet formula is: `ROUND(RATIO(Infected, Population) * 100)`. Two things are written in it. A **metric** is an expression that gives a number at one instant. A **constraint** is an expression that gives a condition, at one instant or over a whole run: `ALWAYS[0, 100](Infected < 500)`.

This layer is a prototype. Metrics reach the simulator through the TypeScript body an expression lowers to. A constraint is kept in the model as its text, in `SDCPN.constraints`, and the net-wide check reports what does not check in it. `compileHirArtifacts` compiles its comparisons, and a single run judges it through the [constraint monitor](layer:core.simulation.constraint-monitor).

## Stages

The language is built in stages. Each stage adds to the function table or to the formula tree and changes nothing of what the stage before it wrote, so a constraint saved at stage 1 reads the same at every later one.

1. **Built: write and check.** A constraint is a condition at one instant, joined to others with `and`, `or` and `not`, and `ALWAYS` and `EVENTUALLY` over the rest of the run or a window of it. It is checked as it is typed, saved with the model, and lowered to a `ConstraintProgram`.
2. **Built: judge a single run.** Whether a constraint holds on a run, by what margin, and the first instant an `ALWAYS` fails at, while the run is computed. The [constraint monitor](layer:core.simulation.constraint-monitor) does it in the event simulation worker, on every instant of the run. `evaluateExpression` is a second, simpler judge, which reads a trace at its sample times. The editor uses it for the value of a condition on the initial marking.
3. **Next: measure.** The share of the runs of a Monte Carlo experiment that hold, and the margin as a number for optimisation. A monitor already gives the margin of one run.
4. **Later: more to write.** `UNTIL`, and `=>` as another way to write `not a or b`.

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
primary     = number | "true" | "false" | name | call | path
            | "!" postfix | "(" expression ")"
call        = word [ window ] "(" arguments ")"
window      = "[" number "," number "]"
arguments   = [ expression { "," expression } ]
path        = "." word
name        = word | '"' any text without a quote '"'
word        = letter or "_", then letters, digits and "_"
number      = digits [ "." digits ] [ "e" [ "+" | "-" ] digits ]
```

- A word followed by `(` or `[` is a call. The words `and`, `or`, `not`, `true` and `false` are read in any case, and so are function names. A place called `Not` is written `"Not"`.
- A time window is written in square brackets between the name of `ALWAYS` or `EVENTUALLY` and its parenthesis: `ALWAYS[0, 10](Queue <= 5)`. Its bounds are two numbers written out, times counted from the instant the condition is judged at. Without a window the function reads the rest of the run. Square brackets are written for nothing else: a hint marks an argument that can be left out with `?`. A window given as two more arguments, `ALWAYS(Queue <= 5, 0, 10)`, is an error that carries the rewrite as its fix.
- `==`, `!=`, `&&` and `||` are read as `=`, `<>`, `and` and `or`. `!` is `not` for the one operand after it, as in TypeScript.
- `-a ^ 2` is `-(a ^ 2)`, and `a ^ b ^ c` is `a ^ (b ^ c)`.

The functions are one table, `functions.ts`: each has its parameters, its result and whether it reads a whole run, and where it has one, the form that works on a list. Checking, completion, the argument hint and lowering all read that table, so a function is added in one place.

## Types

Every part of an expression is one of three things: a number, a condition, or a list of tokens. Arithmetic takes numbers, a comparison takes two numbers and gives a condition, and `and`, `or` and `not` take conditions. `ALWAYS` and `EVENTUALLY` read a whole run: a condition built from one of them does too.

- A metric must be one number that reads one instant. A list of tokens where a number is needed is how many tokens it holds, so a metric that is a list is its count.
- A constraint must be a condition. A number alone is unfinished: a comparison starts with one.

## Lists of tokens

A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`, `FILTER(Queue, .urgent) * 2`. `.count` after a list says the same, and is the only name a list has after a dot. No single token is reached by its position: a list is filtered or aggregated.

| Written                                          | Gives    |
| ------------------------------------------------ | -------- |
| `list`, `list.count`                             | a number |
| `FILTER(list, condition)`                        | a list   |
| `SUM(list, value)`                               | a number |
| `AVERAGE`, `MIN`, `MAX(list, value, otherwise?)` | a number |

`SUM`, `AVERAGE`, `MIN` and `MAX` also take several numbers, as in `MAX(a, b)`. `RATIO(part, whole, otherwise?)` divides two numbers.

Given a list first, those four are read by the argument after it. Where it reads the token, the call is over the tokens of the list: `MAX(Queue, .wait)`. Where it reads none, every argument is a number and each list is its count: `MAX(Queue, Served)` is the larger of two counts. The check decides, in `checkExpression`, and evaluation and lowering read its answer from `overTokens`.

- **The argument after the list is computed per token.** In it `.name` is an attribute of that token. There is no list of numbers: `SUM(Queue, .wait * .priority)` computes the product for each token and adds them up.
- **Nothing to compute from gives 0, or the last argument.** `.count` and `SUM` of an empty list are 0. `AVERAGE`, `MIN` and `MAX` take one more argument for an empty list, and `RATIO` one for a whole of 0. Without it they give 0.
- **A place whose tokens carry no attributes is its count only.** There is nothing to compute per token, so a function on that list is an error.

## Names

A name is looked up among the places, then the parameters, then the metrics. A place stands for the list of its tokens, a parameter for its value, a metric for its value.

In a net, the name of a place, a parameter, a metric and a token attribute is its `name`. A net gives no two of its places, parameters and metrics one name, so the order of the lookup settles nothing there.

A metric reads another metric by its name. Reading must end: a metric that reads itself, straight or through others, is an error at the name that starts the chain. A metric written in TypeScript is read too: its value is unknown to the editor, and the body reads it as `metrics["Name"]`, which the metric surface resolves.

## What an expression lowers to

**A metric lowers to the body of a metric function**, in TypeScript, on the metric surface the simulator already compiles: `return`, then the expression. A metric it reads is written out in that body, so each metric stays one self-contained function and nothing downstream knows about expressions. The body goes through `lowerTypeScriptToHir` like any metric: a metric needs no HIR of its own.

**Each function on a list lowers to one loop.** The metric surface loops over the tokens of a place with `reduce` and has no filter. A `FILTER` is therefore not lowered where it is written: it is kept as a condition, and written into the loop of the function that ends the list. No list is ever built.

**A constraint lowers to a `ConstraintProgram`**: the atoms and the formula over them. An atom is one comparison, kept as two TypeScript expressions of the metric surface: the condition, and a margin that is zero or more where the comparison holds. The formula is a tree of `not`, `and`, `or`, `always` and `eventually` over atom numbers. It reads no state, so it is not HIR: HIR describes what is computed from one frame, and the formula describes what is remembered between frames. `horizon` is how long after an instant the formula still reads, which is what a monitor has to keep.

## Interface

Other blocks import `expression.ts`:

- `analyzeExpression(text, model, target)` tokenizes, parses, checks and lowers a text. It answers the tokens, the tree, each name with what it stands for, the diagnostics, the type, the formatted text and the lowered form.
- `evaluateExpression(tree, references, on)` computes a tree on the values of one instant, or on a trace of samples for a constraint that reads a run.
- `valuesOfModel(model)` gives the values of a model, a metric's computed from its expression.
- `readMetricExpression(code)`, `writeMetricExpression(text, body, previousCode)` and `staleMetricCodes(metrics, names)` read and write the expression kept in a metric's code. `metricCodesAfterEdit(metrics, metricId, text, names)` answers every code that changes when one metric takes a text, and `isTypeScriptMetric(code)` says whether a metric holds no expression.
- `expressionModelOfNet(net, marking)` in `net-model.ts` gives the model an expression of a net is written against: its places, parameters and metrics, with their values where a marking is given.
- `renameInExpression(text, model, target, renames)` in `rename.ts` writes a text again with the names that changed. A change of name calls it for each metric and constraint, in [the document](layer:core.document).
- `expressionFunctions`, `functionNamed`, `parametersOf`, `parameterAt` and `signatureOf` describe the functions, and `walkExpression` and `writeName` read and write a tree.

And `assist.ts`, for writing an expression from a request in words:

- `assistExpression({ request, current, model, target, call })` asks a language model for an expression, checks it, and tells the model what the check says until one passes or the attempts run out. It answers the expression that checks, the model's reason where it says the request cannot be written, or that none checked.
- `assistInstructions(model, target)` is what the model is told first: the language, the functions, and the names of the net.
- `canAssist(request, current, model, target)` says whether there is something to ask: words, or an expression with something to fix.

## Rules

**The text is the stored form.** A metric's `code` stays what the simulator compiles. Its first lines are comments that hold the expression, one per line of it, and the rest is the body lowered from it. An expression that does not check keeps the body of the last one that did, so a metric never stops compiling while its text is being typed.

**A body follows its text.** A metric's body writes out the metrics it reads, so it goes stale when one of them changes. `staleMetricCodes` answers every metric whose body no longer follows from its expression, and whoever changes a metric applies them.

**Parsing does not stop at an error.** A missing operand becomes a `missing` node and a diagnostic, and the rest of the text is still read. A diagnostic is `incomplete` where more typing can still make the text valid: at the end of the text, before a comma or a closing parenthesis, and in a call that lacks arguments.

**Formatting changes no meaning.** It sets the spaces and writes the names of functions and the words of a condition in capitals. Parentheses and the order of the text stay as written.

**What a model writes is checked before it is given.** `assistExpression` holds no model and no key: the caller gives the function that reaches one. Each expression that comes back goes through `analyzeExpression` with the same model and target as the field, and only one with no diagnostic is answered. One that fails goes back to the model with each diagnostic: the text it is on, the message, and the fix the editor offers. The instructions are written from the function table, so a function added there is one the model is told of.
