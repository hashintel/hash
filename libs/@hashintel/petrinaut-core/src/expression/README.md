---
layer: core.expression
role: The grammar of the expression language of metrics and constraints, from a text to a tree and back
---

# Expressions

An expression is a formula over the names of a model, written the way a spreadsheet formula is: `ROUND(RATIO(Infected, Population) * 100)`. Two things are written in it. A **metric** is an expression that gives a number at one instant. A **constraint** is an expression that gives a condition, at one instant or over a whole run: `ALWAYS[0, 100](Infected < 500)`.

## How a text is read

A text goes through two stages, each in the file of its name.

| Stage    | File          | Gives                                                                                     |
| -------- | ------------- | ----------------------------------------------------------------------------------------- |
| Tokenize | `tokenize.ts` | The tokens of the text, each with where it is.                                            |
| Parse    | `parse.ts`    | The tree of `syntax.ts`, and what does not parse. `format.ts` writes a tree back as text. |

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
- A time window is written in square brackets between the name of a function and its parenthesis: `ALWAYS[0, 10](Queue <= 5)`. Its bounds are two numbers written out. Square brackets are written for nothing else.
- `==`, `!=`, `&&` and `||` are read as `=`, `<>`, `and` and `or`. `!` is `not` for the one operand after it, as in TypeScript. A text is written back with `NOT`, in parentheses where the word would take more than `!` did: `!open = FALSE` comes back as `(NOT open) = FALSE`.
- A comparison takes one operator. `0 < rate < 10` is an error, and a range is written `0 < rate AND rate < 10`.
- `-a ^ 2` is `-(a ^ 2)`, and `a ^ b ^ c` is `a ^ (b ^ c)`.
- A number is read as a double. One too large for a double, such as `1e999`, is an error.

## Interface

Other blocks import `index.ts`, which lists what the layer gives in the order a text is read:

- **The grammar.** `walkExpression(tree, visit)` visits every node of a tree, and `writeName(name)` writes a name as a text reads it.

## Rules

**Parsing does not stop at an error.** A missing operand becomes a `missing` node and a diagnostic, and the rest of the text is still read. A diagnostic is `incomplete` where more typing can still make the text valid: at the end of the text, and before a comma or a closing parenthesis.

**A text of more than 250 tokens, or one nested more than 32 levels, is not read.** It has one diagnostic and no tree. The analysis and the compile of a body walk a text by recursion, one level per operator of a chain and a deeper one per level of nesting. A text at both limits compiles in under a third of the call stack at its default size.

**Only a text that checks is formatted.** Formatting sets the spaces and writes the names of functions and the words of a condition in capitals. The order of the text stays as written, and so do its parentheses, with one pair added where `!` was written before an operand of a comparison or of arithmetic: `NOT` alone would take the whole comparison. A text with a diagnostic has no formatted text, so a text in error stays as it was typed.

## What is not built

- `UNTIL`, and `=>` as another way to write `not a or b`.
