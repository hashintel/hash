---
layer: core.expression
role: The expression language of metrics and constraints, with its check against the names of a model
---

# Expressions

An expression is a formula over the names of a model, written the way a spreadsheet formula is: `ROUND(RATIO(Infected, Population) * 100)`. Two things are written in it. A **metric** is an expression that gives a number at one instant. A **constraint** is an expression that gives a condition, at one instant or over a whole run: `ALWAYS[0, 100](Infected < 500)`.

## How a text is read

A text goes through three stages, each in the file of its name.

| Stage    | File          | Gives                                                                                     |
| -------- | ------------- | ----------------------------------------------------------------------------------------- |
| Tokenize | `tokenize.ts` | The tokens of the text, each with where it is.                                            |
| Parse    | `parse.ts`    | The tree of `syntax.ts`, and what does not parse. `format.ts` writes a tree back as text. |
| Check    | `check.ts`    | What each name stands for in a model, the type of each part, and what does not fit.       |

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

The functions are one table, `functions.ts`: each has its parameters, its result and whether it reads a whole run, and where it has one, the form that works on a list. Whatever needs to know a function reads that table, so a function is added in one place.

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

Given a list first, those four are read by the argument after it. Where it reads the token, the call is over the tokens of the list: `MAX(Queue, .wait)`. Where it reads none, every argument is a number and each list is its count: `MAX(Queue, Served)` is the larger of two counts. The check decides, in `checkExpression`, and answers it as `overTokens`.

- **The argument after the list is computed per token.** In it `.name` is an attribute of that token. There is no list of numbers: `SUM(Queue, .wait * .priority)` computes the product for each token and adds them up.
- **Nothing to compute from gives 0, or the last argument.** `.count` and `SUM` of an empty list are 0. `AVERAGE`, `MIN` and `MAX` take one more argument for an empty list, and `RATIO` one for a whole of 0. Without it they give 0.
- **A place whose tokens carry no attributes is its count only.** There is nothing to compute per token, so a function on that list is an error.

## Names

A name is looked up among the places, then the parameters, then the metrics. A place stands for the list of its tokens, a parameter for its value, a metric for its value.

In a net, the name of a place, a parameter, a metric and a token attribute is its `name`. A net gives no two of its places, parameters and metrics one name, so the order of the lookup settles nothing there.

A metric reads another metric by its name. Reading must end: a metric that reads itself, straight or through others, is an error at the name that starts the chain.

## Interface

Other blocks import `index.ts`, which lists what the layer gives in the order a text is read:

- **The grammar.** `tokenizeExpression(text)`, `parseExpression(tokens, textLength)` and `formatExpression(tree)` turn a text into a tree and a tree back into a text. `walkExpression` and `writeName` read and write a tree.
- **The check.** `checkExpression(tree, model, target)` resolves each name against an `ExpressionModel`, gives every part its type and reports what does not fit. `expressionFunctions`, `functionNamed`, `parametersOf`, `parameterAt` and `signatureOf` describe the functions.

## Rules

**Parsing does not stop at an error.** A missing operand becomes a `missing` node and a diagnostic, and the rest of the text is still read. A diagnostic is `incomplete` where more typing can still make the text valid: at the end of the text, before a comma or a closing parenthesis, and in a call that lacks arguments.

**Formatting changes no meaning.** It sets the spaces and writes the names of functions and the words of a condition in capitals. Parentheses and the order of the text stay as written.

**A text saved today reads the same later.** What is added to the language adds to the function table, and changes nothing of what a text already writes.

## What is not built

- `UNTIL`, and `=>` as another way to write `not a or b`.
