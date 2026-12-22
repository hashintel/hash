---
layer: core.dsl
role: A net written as text, with its parser, the net it builds, its checks, its completion and its Monaco grammar
---

# The net DSL

A net written as text: one declaration per object, in a `.petrinaut` file.

```petrinaut
net "Coffee counter"

parameter service_rate = 0.5

place Waiting {
  capacity: 10
}
place Baristas
place Served

transition Serve: Waiting, Baristas -> Served, Baristas {
  rate { return parameters.service_rate; }
}

metric QueueLength = Waiting
constraint QueueStaysShort = ALWAYS(Waiting <= 8)

scenario MorningRush {
  Waiting = 6
  Baristas = 2
}
```

This layer is experimental. The package publishes it as `@hashintel/petrinaut-core/dsl`. The main entry does not export it, and no other layer of Core imports it. The `/dsl` page of the website is its one reader.

## One rule

The line of a declaration carries its keyword and its name, then after a colon its type, or for a transition its arcs, then for a parameter, a metric and a constraint its value after `=`. Everything else goes in a block after the line, one property per line, and a declaration with nothing to add has no block. The block opens on the line of its declaration, or on the next one.

```petrinaut
place Buffer

place BufferWithCapacity {
  capacity: 2
}

place Inbox: Ticket {
  description: "Tickets nobody has picked up yet."
}
```

A property is written `key: value`. A function body can follow its key with no colon, as `guard { return true; }`, and `guard: { return true; }` reads the same.

The parser finds the end of a function body by counting its braces outside texts, templates and comments. It does not read a regular expression literal, so one that holds a brace or a quote is written `new RegExp("[{]")`.

The net keeps a function body without the indentation its lines of code share and without the spaces that end them. A line inside a template literal is kept as it is written: its indentation and the spaces that end it are part of what the template says.

A token type is the one declaration whose block holds something else: the dimensions of its tokens, one per line. Its properties stand in square brackets after its name.

```petrinaut
type Signal

type Ticket [color: #f59e0b] {
  age: Real
  urgent: Boolean
}
```

## Declarations

| Declaration  | Line                                         | Block                                             |
| ------------ | -------------------------------------------- | ------------------------------------------------- |
| `net`        | `net "Title"`                                | `description`                                     |
| `type`       | `type Ticket [color: #f59e0b]`               | its dimensions, as `age: Real`                    |
| `parameter`  | `parameter retries: Integer = 3`             | `title`                                           |
| `dynamics`   | `dynamics Motion: Body`                      | `arity`, `derivative`, `title`                    |
| `place`      | `place Inbox: Ticket`                        | `dynamics`, `capacity`, `title`, `description`    |
| `transition` | `transition Serve: Waiting -> Served`        | `rate`, `guard`, `kernel`, `title`, `description` |
| `metric`     | `metric Backlog = Inbox + InProgress`        | `title`, `description`                            |
| `constraint` | `constraint Bounded = ALWAYS(Backlog <= 20)` | `title`, `description`                            |
| `scenario`   | `scenario Monday`                            | `title`, `description`, what it sets              |

The word after the keyword is the name of the object: what code, expressions and the rest of the text call it. A name follows the rules of [`validation/`](../validation/README.md): PascalCase for everything but a parameter and a dimension, which are snake_case. `title` is free text for readers, on any declaration but `net`, and an object with none goes by its name. `//` starts a comment.

A keyword that opens a declaration is the name of no declaration: `parameter net = 1` is refused. A block or an expression left open therefore ends at a line that opens a declaration. A dimension can be called like a keyword, as in `type: String`.

A text is in double quotes and ends on its line. In a text `\"` is a quote, `\\` a backslash and `\n` a line end. Before any other character a backslash gives that character.

A number is written in decimal, as `12`, `-0.5` or `2e3`. One too large to be a number, as `1e309`, is refused.

**Token types.** The block lists the dimensions of a token, each `name: Type`, with the types `Real`, `Integer`, `Boolean`, `Uuid` and `String`. A comma can follow a dimension, and two dimensions on one line are read without one. The properties `color`, `title` and `description` stand in square brackets after the name, each `key: value`, with a comma between two. A comma before the first, after the last or beside another is read as nothing. The brackets close on the line they open on. A color is written `#rrggbb`, and a type with none takes one from a fixed list.

**Parameters.** `true` or `false` makes a `Boolean` parameter and a number a `Real` one. A type after the name says otherwise, as in `parameter retries: Integer = 3`.

**Places.** `place Inbox: Ticket` is a place whose tokens are of the token type `Ticket`. A place with no type holds tokens that carry nothing. `dynamics: Motion, Gravity` lists the differential equations that move its tokens, each one over the type of the place.

**Dynamics.** `dynamics Motion: Body` declares a differential equation over the tokens of a token type, and a place lists the ones it runs. `derivative` is the TypeScript function body that returns how fast each dimension of a token changes. It reads `parameters` and `token`. With `arity: 2` the equation couples two tokens: the body reads `tokens` and returns one record per token, and the simulator applies it to every pair of tokens of the place. An arity is a whole number from 1 to 8. The rate of change of a token is the sum of what every equation of its place returns for it.

```petrinaut
type Body {
  x: Real
  vx: Real
}

dynamics Motion: Body {
  derivative { return { x: token.vx }; }
}

place Space: Body {
  dynamics: Motion
}
```

**Transitions.** The arcs stand on the line, after the colon: `Inputs -> Outputs`, places separated by commas. A number before a place is the weight of its arc. `read` or `inhibit` before an input makes a read arc or an inhibitor arc. A side with no place is written `()`, so `() -> Out` is a source and `In -> ()` a sink. Parentheses stand for nothing else: places are never written between them. A transition with no colon has no arc.

A long list goes on over the next lines, after the colon, after a comma, and before or after the arrow:

```petrinaut
transition Serve:
    Waiting, read Open, 2 Baristas
    -> Served, 2 Baristas {
  rate: 0.5
}
```

`rate` takes a number, 0 or more, as in `rate: 20`, or a TypeScript function body, and makes the transition stochastic. `guard` takes a function body that returns a condition. A transition with neither fires as soon as it is enabled. `kernel` is the function body that returns the tokens of the output places, and a transition needs one where an output place has a token type with dimensions. The bodies are the ones the editor's code panels hold: they read `parameters` and `input`.

**Metrics and constraints.** What follows `=` is an expression of the [expression language](../expression/README.md), to the end of the line. It goes on past the line while a parenthesis is open, up to a blank line or a line that opens a declaration, and a line inside the parentheses can end with a comment. A metric written in TypeScript cannot be written here.

The expression can stand between braces, and then it takes as many lines as it needs, blank ones included, up to the closing brace. A block of properties follows the closing brace as it follows a line.

```petrinaut
metric AverageRadius = {
  AVERAGE(Space, SQRT(.x * .x + .y * .y))
}
```

**Scenarios.** A line `Name = value` sets what the run starts with. A PascalCase name is a place: a number of tokens, or for a place whose tokens carry values the tokens themselves, as `[{ age: 4, urgent: true }]`. A token sets each dimension of its type once, and a comma can follow a value or a token. A snake_case name is a parameter, and the value replaces its default.

## Grammar

```ebnf
file        = { declaration } ;
declaration = net | type | parameter | dynamics | place | transition | metric | constraint | scenario ;
net         = "net" , [ text ] , [ block ] ;
type        = "type" , name , [ brackets ] , [ "{" , { dimension , [ "," ] } , "}" ] ;
brackets    = "[" , { "," } , [ setting , { "," , { "," } , setting } ] , { "," } , "]" ;
setting     = key , ":" , ( text | color ) ;
dimension   = name , ":" , ( "Real" | "Integer" | "Boolean" | "Uuid" | "String" ) ;
color       = "#" , 6 * hex digit ;
parameter   = "parameter" , name , [ ":" , ( "Real" | "Integer" | "Boolean" ) ] , "=" , ( number | boolean ) , [ block ] ;
dynamics    = "dynamics" , name , ":" , name , [ block ] ;
place       = "place" , name , [ ":" , name ] , [ block ] ;
transition  = "transition" , name , [ ":" , arcs ] , [ block ] ;
arcs        = ( input , { "," , input } | "(" , ")" ) , "->" , ( output , { "," , output } | "(" , ")" ) ;
input       = [ "read" | "inhibit" ] , [ integer ] , name ;
output      = [ integer ] , name ;
metric      = "metric" , name , "=" , written , [ block ] ;
constraint  = "constraint" , name , "=" , written , [ block ] ;
written     = expression | "{" , expression , "}" ;
scenario    = "scenario" , name , [ "{" , { assignment | property } , "}" ] ;
assignment  = name , "=" , ( number | boolean | tokens ) ;
tokens      = "[" , { token , [ "," ] } , "]" ;
token       = "{" , { name , ":" , value , [ "," ] } , "}" ;
value       = number | boolean | text ;
block       = "{" , { property } , "}" ;
property    = key , ":" , ( text | number | names | body ) | key , body ;
names       = name , { "," , name } ;
body        = "{" , TypeScript function body , "}" ;
```

`dslProperties` in `syntax.ts` lists the properties of each declaration with the form of their values. The parser, the completion and the grammar for Monaco read that one table.

## What a text builds

`analyzeDsl(text)` parses the text, builds the net and checks it. It answers with the net, the title of the `net` line and the diagnostics in the order of the text. It answers for any text: one nested deeper than the parser can follow gets one diagnostic and no net.

The net is `null` while the text cannot be read as one: a line does not parse, a name is not a name of its kind or is declared twice, an arc names a place nothing declares, a value is of the wrong type. A host that shows the net keeps the last one it got.

Three kinds of diagnostic leave the net standing, so the editor can show it: an expression that does not check, a transition that needs a `kernel` and has none, and a differential equation with no `derivative`. A metric whose expression does not check keeps its text and computes nothing until it checks, and an equation with no body changes nothing.

The text gives no id. Each object takes the id its kind and its name give, the way `readNamedReferences` reads a file that names its objects, and what refers to it holds that id. The same text builds the same ids each time, and an object keeps its id while its name stands. An object written under another name is another object to a host that holds the net by id.

The text says nothing of the drawing. Every place and transition is at `x: 0, y: 0`, and the host lays the net out.

## Interface

`src/dsl.ts` is the entry. It exports:

| Name                                                              | What it is                                                                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `analyzeDsl`                                                      | The net, its title and the diagnostics of a text                                                                |
| `completeDsl`                                                     | What can be written at an offset: keywords, properties, names, and inside an expression its names and functions |
| `dslMonarchLanguage`, `dslLanguageConfiguration`, `dslLanguageId` | The language for Monaco, as plain data                                                                          |
| `dslExamples`                                                     | Nets written in the DSL, which the tests compile                                                                |
| `dslFileExtension`                                                | `.petrinaut`                                                                                                    |

A snippet of a completion is in the snippet syntax of the Language Server Protocol. Core does not load Monaco: the host registers the grammar, with Monaco's TypeScript language for the function bodies. The grammar names its tokens with the names Monaco's stock themes colour, such as `keyword`, `key`, `type` and `variable`, so the host defines no theme rule.

| File           | Role                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------- |
| `syntax.ts`    | The keywords, the properties of each block, and the tree                                           |
| `parse.ts`     | The parser. It reads past what it cannot read, so the tree serves completion in a text being typed |
| `build-net.ts` | The net of a tree, with the checks on names, references and values                                 |
| `analyze.ts`   | `analyzeDsl`                                                                                       |
| `complete.ts`  | `completeDsl`                                                                                      |
| `language.ts`  | The Monarch grammar and the language configuration                                                 |
| `examples.ts`  | The examples                                                                                       |

## Stages

The language grows one stage at a time. Each stage is usable alone.

1. **Flat nets.** The stage this folder holds: token types, parameters, differential equations and the dynamics of a place, places, transitions with rates, guards and kernels, metrics and constraints as expressions, scenarios that set tokens and parameters. Syntax, names, references, values and expressions are checked in the text.
2. **Function bodies checked in the text.** The editor that shows the net reports an error in a `rate`, a `guard`, a `kernel` or a `derivative`. Marking it in the text needs that check and a map from a body to its lines. The check is the TypeScript compiler: behind this entry in a worker, or the diagnostics of the editor that shows the net.
3. **A printer.** A net written back as text, so a net drawn in the editor opens in the DSL and a text keeps its comments on a round trip.
4. **Composition.** Components, their ports, instances and fusions, and imports of a library.
5. **The rest of a scenario.** Scenario parameters and an initial state computed by code.
6. **Visualizers.** The drawing a place gives its tokens, which is JSX.

A place that keeps its list of equations while its dynamics are switched off has no form in the text: a place runs the equations it lists.

Rates and guards as expressions wait on the expression language: it lowers to a metric and to a constraint only.
