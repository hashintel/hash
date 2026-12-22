# The expression language

A metric and a constraint each hold one `expression` in this language. The tool that adds or updates one takes it as `expression`.

A metric and a constraint are each one formula over the names of the root net, in a small language of its own. It is not TypeScript, a spreadsheet formula or SQL: only what is listed here exists, and the editor rejects anything else. A metric gives one number at one instant of a run: `RATIO(Infected, Susceptible + Infected + Recovered)`. A constraint gives a condition: `Queue <= 10`. Write metrics this way always; do not ask the user which language to use.

- Values are numbers, conditions (`true`, `false`), texts and lists of tokens. There are no arrays, no objects and no statements.
- Arithmetic is `+`, `-`, `*`, `/` and `^`. Parentheses group.
- A place is the list of its tokens. Written where a number is needed, a list is how many tokens it holds: `Infected / Population`, `Queue > 10`. `Place.count` says the same and is never needed. `count` is the only thing written after a dot on a list, and no token is reached by its position.
- In the argument a function computes for each token, an attribute of that token is a name after a dot: `.wait`. An attribute is never read from a place itself.
- A place whose tokens carry no attributes is its count only: no function on a list works on it.
- A parameter stands for its value, and so does a metric. A metric cannot read itself.
- A name that is not one plain word is written between double quotes: `"Served today"`.
- A text is written between single quotes, with a quote inside it written twice: `'contract'`, `'driver''s seat'`. An attribute of a token can be a text, and a text is compared with `=` or `<>` to another text and nothing else: `FILTER(Orders, .kind = 'contract')`. No function takes or gives a text, and neither a parameter nor a metric is one.
- Where a function has nothing to compute from, it gives 0, or its last argument where it takes an `otherwise`.
- A function is written before its arguments, in capitals: `ROUND(RATIO(Infected, Population) * 100)`.
- Comparisons are `<`, `<=`, `>`, `>=`, `=` and `<>`. Conditions combine with `AND`, `OR` and `NOT`.
- What works on a list of tokens takes the list first, then what it computes for each token: `SUM(Queue, .wait * .priority)`, `FILTER(Queue, .urgent)`.
- `SUM`, `AVERAGE`, `MIN` and `MAX` are over the tokens of a list only where the argument after the list reads the token: `MAX(Queue, .wait)`. Where it reads none, every argument is a number: `MAX(Queue, Served)` is the larger of two counts.

Functions. These are all the functions there are. An argument followed by a question mark can be left out, and so can a time window. `ALWAYS` and `EVENTUALLY` read a whole run and are written in a constraint only.

- `MIN(value, …)`: The smallest of the values.
- `MIN(tokens, value, otherwise?)`: The smallest value among the tokens. For none it gives the last argument, or 0 without one.
- `MAX(value, …)`: The largest of the values.
- `MAX(tokens, value, otherwise?)`: The largest value among the tokens. For none it gives the last argument, or 0 without one.
- `SUM(value, …)`: The values added up.
- `SUM(tokens, value)`: The value of each token, added up. No token adds up to 0.
- `AVERAGE(value, …)`: The mean of the values.
- `AVERAGE(tokens, value, otherwise?)`: The mean value of the tokens. For none it gives the last argument, or 0 without one.
- `ABS(value)`: The value without its sign.
- `SQRT(value)`: The square root.
- `EXP(value)`: e raised to the value.
- `LN(value)`: The natural logarithm.
- `LOG10(value)`: The logarithm in base 10.
- `ROUND(value)`: The nearest whole number.
- `FLOOR(value)`: The whole number at or below the value.
- `CEILING(value)`: The whole number at or above the value.
- `IF(condition, then, otherwise)`: One value where the condition holds, the other where not.
- `RATIO(part, whole, otherwise?)`: The part divided by the whole. Where the whole is 0 it gives the last argument, or 0 without one.
- `FILTER(tokens, condition)`: The tokens the condition holds for.
- `ALWAYS[from, to](condition)`: Holds where the condition holds at every instant: of the rest of the run, or of the window [from, to] counted from now.
- `EVENTUALLY[from, to](condition)`: Holds where the condition holds at some instant: of the rest of the run, or of the window [from, to] counted from now.
