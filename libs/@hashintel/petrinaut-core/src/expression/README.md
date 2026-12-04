---
layer: core.expression
role: The expression language of metrics and constraints, with its two written styles, its check against the names of a model, and what each kind of expression lowers to
---

# Expressions

An expression is a formula over the names of a model, written the way a spreadsheet formula is: `ROUND(RATIO(Infected, Population) * 100)`. Two things are written in it. A **metric** is an expression that gives a number at one instant. A **constraint** is an expression that gives a condition, at one instant or over a whole run: `ALWAYS(Infected < 500, 0, 100)`.

This layer is a prototype. Metrics reach the simulator through the TypeScript body an expression lowers to. A constraint is kept in the model as its text, in `SDCPN.constraints`, and the net-wide check reports what does not check in it; nothing compiles a constraint yet.

## Two styles, one tree

An expression is written in one of two styles, and both are read into the same tree. They differ in how they write what works on a list of tokens.

| Formula                              | Fluent                             |
| ------------------------------------ | ---------------------------------- |
| `SUM(FILTER(Queue, .urgent), .wait)` | `Queue.filter(.urgent).sum(.wait)` |
| `REDUCE(Queue, MAX(acc, .wait), 0)`  | `Queue.reduce(max(acc, .wait), 0)` |
| `NOT .urgent AND .wait <> 0`         | `!.urgent && .wait != 0`           |

- **A formula** writes a function before its arguments, in capitals.
- **The fluent style** writes a function on a list as a method of the list. It writes names in lower case and the operators of TypeScript.
- **In both, an attribute of the token a function is on is a name after a dot**, `.wait`, and the result so far of a `REDUCE` is `acc`.

A method call is the same node as the function call with the list as its first argument, so checking, evaluation and lowering are written once. `convertExpressionText` writes a text of one style in the other.

## Grammar

```text
expression  = "let" word "=" expression "in" expression | implication
implication = disjunction [ "=>" implication ]
disjunction = conjunction { "or" conjunction }
conjunction = negation { "and" negation }
negation    = "not" negation | comparison
comparison  = sum [ ( "<" | "<=" | ">" | ">=" | "=" | "<>" ) sum ]
sum         = product { ( "+" | "-" ) product }
product     = unary { ( "*" | "/" ) unary }
unary       = "-" unary | power
power       = postfix [ "^" unary ]
postfix     = primary { "." word | "." word "(" arguments ")" }
primary     = number | "true" | "false" | name | call | path
            | "!" postfix | "(" expression ")"
call        = word "(" arguments ")"
arguments   = [ expression { "," expression } ]
path        = "." word
name        = word | '"' any text without a quote '"'
word        = letter or "_", then letters, digits and "_"
number      = digits [ "." digits ] [ "e" [ "+" | "-" ] digits ]
```

- A method, `"." word "(" arguments ")"`, is read in the fluent style only.
- A word followed by `(` is a call. The words `and`, `or`, `not`, `true`, `false`, `let` and `in` are read in any case, and so are function names. A place called `Not` is written `"Not"`.
- `let name = value in body` gives a value a name for the length of `body`. It reaches as far right as it can, so a chain of them needs no parentheses: `let a = 1 in let b = a * 2 in a + b`. Inside a call it ends at the comma or the parenthesis that ends the argument.
- `==`, `!=`, `&&` and `||` are read as `=`, `<>`, `and` and `or` in both styles. `!` is `not` for the one operand after it, as in TypeScript.
- `AND(a, b)` and `OR(a, b)` are the function forms of the two words.
- `-a ^ 2` is `-(a ^ 2)`, and `a ^ b ^ c` is `a ^ (b ^ c)`.

The functions are one table, `functions.ts`: each has its parameters, its result and whether it reads a whole run, and where it has one, the form that works on a list. Checking, completion, the argument hint and lowering all read that table, so a function is added in one place.

## Types

Every part of an expression is one of three things: a number, a condition, or a list of tokens. Arithmetic takes numbers, a comparison takes two numbers and gives a condition, and `and`, `or`, `not` and `=>` take conditions. `ALWAYS`, `EVENTUALLY` and `UNTIL` read a whole run: a condition built from one of them does too.

- A metric must be one number that reads one instant. A list of tokens where a number is needed is how many tokens it holds, so a metric that is a list is its count.
- A constraint must be a condition. A number alone is unfinished: a comparison starts with one.

## Lists of tokens

A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`, `FILTER(Queue, .urgent) * 2`. `.count` after a list says the same, and is the only name a list has after a dot. No single token is reached by its position: a list is filtered, reduced or aggregated.

| Formula                                                     | Fluent                                                 | Gives    |
| ----------------------------------------------------------- | ------------------------------------------------------ | -------- |
| `list`, `list.count`                                        | `list`, `list.count`                                   | a number |
| `FILTER(list, condition)`                                   | `list.filter(condition)`                               | a list   |
| `SUM(list, value)`                                          | `list.sum(value)`                                      | a number |
| `AVERAGE`, `MIN`, `MAX`, `MEDIAN(list, value, [otherwise])` | `list.average(value, [otherwise])` and the others      | a number |
| `PERCENTILE(list, value, share, [method], [otherwise])`     | `list.percentile(value, share, [method], [otherwise])` | a number |
| `REDUCE(list, step, initial)`                               | `list.reduce(step, initial)`                           | a number |

`SUM`, `AVERAGE`, `MIN` and `MAX` also take several numbers, as in `MAX(a, b)`. `RATIO(part, whole, [otherwise])` divides two numbers.

Given a list first, those four are read by the argument after it. Where it reads the token, the call is over the tokens of the list: `MAX(Queue, .wait)`. Where it reads none, every argument is a number and each list is its count: `MAX(Queue, Served)` is the larger of two counts. The check decides, in `checkExpression`, and evaluation and lowering read its answer from `overTokens`. A method is over the tokens whatever it is given, so `Queue.max(5)` is an error: the same tree written as a function would be a function of numbers.

- **The argument after the list is computed per token.** In it `.name` is an attribute of that token. There is no list of numbers: `SUM(Queue, .wait * .priority)` computes the product for each token and adds them up.
- **`REDUCE` builds a number token by token.** The result so far starts as `initial`, and `step` gives what it is after one more token.
- **Nothing to compute from gives 0, or the last argument.** `.count` and `SUM` of an empty list are 0, and `REDUCE` gives its initial value. `AVERAGE`, `MIN`, `MAX`, `MEDIAN` and `PERCENTILE` take one more argument for an empty list, and `RATIO` one for a whole of 0. Without it they give 0.
- **A percentile between two values is linear** unless the method says `lower`, `higher` or `nearest`.
- **A place whose tokens carry no attributes is its count only.** There is nothing to compute per token, so a function on that list is an error.

## Names

A name is looked up among the names around it, innermost first: the values `let`s name, and `acc` inside a `REDUCE`. Then it is looked up among the places, then the parameters, then the metrics. A place stands for the list of its tokens, a parameter for its value, a metric for its value.

In a net, the name of a place, a parameter, a metric and a token attribute is its id. A net gives no two of them one id, so the order of the lookup settles nothing there.

A metric reads another metric by its id, whichever style either is written in. Reading must end: a metric that reads itself, straight or through others, is an error at the name that starts the chain. A metric written in TypeScript is read too: its value is unknown to the editor, and the body reads it as `metrics["id"]`, which the metric surface resolves.

## What an expression lowers to

**A metric lowers to the body of a metric function**, in TypeScript, on the metric surface the simulator already compiles. The `let`s it opens with become constants of that body, so a named number is computed once. A metric it reads is written out in that body, named values included, so each metric stays one self-contained function and nothing downstream knows about expressions. The body goes through `lowerTypeScriptToHir` like any metric: a metric needs no HIR of its own.

**Each function on a list lowers to one loop.** The metric surface loops over the tokens of a place with `reduce` and has no filter and no sort. A `FILTER` is therefore not lowered where it is written: it is kept as a condition, and written into the loop of the function that ends the list. No list is ever built. A percentile is found by counting, for each value, how many are below it, which costs the square of the number of tokens.

**A constraint lowers to a `ConstraintProgram`**: the atoms and the formula over them. An atom is one comparison, kept as two TypeScript expressions of the metric surface: the condition, and a margin that is zero or more where the comparison holds. The formula is a tree of `not`, `and`, `or`, `implies`, `always`, `eventually` and `until` over atom numbers. It reads no state, so it is not HIR: HIR describes what is computed from one frame, and the formula describes what is remembered between frames. `horizon` is how long after an instant the formula still reads, which is what a monitor has to keep.

## Interface

Other blocks import `expression.ts`:

- `analyzeExpression(text, model, target, dialect)` tokenizes, parses, checks and lowers a text. It answers the tokens, the tree, each name with what it stands for, the diagnostics, the type, the formatted text and the lowered form.
- `evaluateExpression(tree, references, on)` computes a tree on the values of one instant, or on a trace of samples for a constraint that reads a run. `evaluateBindings` gives the value of each `let` an expression opens with.
- `valuesOfModel(model)` gives the values of a model, a metric's computed from its expression.
- `convertExpressionText` writes a text in the other style.
- `readMetricExpression(code)`, `writeMetricExpression(text, body, previousCode, dialect)` and `staleMetricCodes(metrics, names)` read and write the expression kept in a metric's code. `metricCodesAfterEdit(metrics, metricId, text, dialect, names)` answers every code that changes when one metric takes a text, and `isTypeScriptMetric(code)` says whether a metric holds no expression.
- `expressionModelOfNet(net, marking)` in `net-model.ts` gives the model an expression of a net is written against: its places, parameters and metrics, with their values where a marking is given.
- `renameInExpression(text, model, target, dialect, renames)` in `rename.ts` writes a text again with the names that changed. The rename of an id calls it for each metric and constraint, in [the document](layer:core.document).
- `expressionFunctions`, `listFunctions`, `functionNamed`, `parametersOf`, `parameterAt`, `signatureOf` and `writeFunctionName` describe the functions, and `walkExpression` and `writeName` read and write a tree.

And `assist.ts`, for writing an expression from a request in words:

- `assistExpression({ request, current, model, target, dialect, call })` asks a language model for an expression, checks it, and tells the model what the check says until one passes or the attempts run out. It answers the expression that checks, the model's reason where it says the request cannot be written, or that none checked.
- `assistInstructions(model, target, dialect)` is what the model is told first: the language in the style asked for, the functions, and the names of the net.
- `canAssist(request, current, model, target, dialect)` says whether there is something to ask: words, or an expression with something to fix.

## Rules

**The text is the stored form.** A metric's `code` stays what the simulator compiles. Its first lines are comments that hold the expression, one per line of it, and the rest is the body lowered from it. The comment says which style the text is in. An expression that does not check keeps the body of the last one that did, so a metric never stops compiling while its text is being typed.

**A body follows its text.** A metric's body writes out the metrics it reads, so it goes stale when one of them changes. `staleMetricCodes` answers every metric whose body no longer follows from its expression, and whoever changes a metric applies them.

**Parsing does not stop at an error.** A missing operand becomes a `missing` node and a diagnostic, and the rest of the text is still read. A diagnostic is `incomplete` where more typing can still make the text valid: at the end of the text, before a comma or a closing parenthesis, and in a call that lacks arguments.

**Formatting changes no meaning.** It sets the spaces, writes the names of functions and the words of a condition as the style has them, and gives each `let` an expression opens with a line of its own. Parentheses and the order of the text stay as written. `layoutExpression(tree, dialect, columns)` writes the same text over lines no longer than `columns` characters, where it can: a call that does not fit takes a line per argument, a step in, and an operation that does not fit breaks after its operator.

**What a model writes is checked before it is given.** `assistExpression` holds no model and no key: the caller gives the function that reaches one. Each expression that comes back goes through `analyzeExpression` with the same model, target and style as the field, and only one with no diagnostic is answered. One that fails goes back to the model with each diagnostic: the text it is on, the message, and the fix the editor offers. The instructions are written from the function table, so a function added there is one the model is told of.

**A name stands for its expression.** A value named by `let` means the same as its expression written out where the name is read. That is how it is lowered inside a constraint and inside a metric another one reads, and it is why a named condition inside `ALWAYS` is judged again at each instant.
