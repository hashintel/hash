import { describe, expect, it } from "vitest";

import { checkDefinition } from "../diagnostics";
import { toPetrinautId } from "../document/petrinaut-id";
import { compilePetrinautModel } from "../simulation/compiled-model";
import { analyzeDsl } from "./analyze";
import { completeDsl } from "./complete";
import { dslExamples } from "./examples";
import { dslMonarchLanguage } from "./language";
import { parseDsl } from "./parse";

/** The diagnostics of `text`, each as its message and the text it points at. */
const problems = (text: string) =>
  analyzeDsl(text).diagnostics.map(({ from, to, message }) => ({
    at: text.slice(from, to),
    message,
  }));

/** The keyword of each declaration the parser reads in `text`. */
const kindsOf = (text: string) =>
  parseDsl(text).document.declarations.map(({ kind }) => kind);

/** The id an object of the net takes from its kind and its name, as in a file that names its objects. */
const idOf = (kind: string, name: string) =>
  toPetrinautId(`entity:/${kind}/${name}`);

/** The id a dimension takes from its token type and its name. */
const dimensionIdOf = (type: string, name: string) =>
  toPetrinautId(`attribute:/${type}/${name}`);

/** The labels offered where `|` stands in `marked`. */
const offered = (marked: string): string[] => {
  const offset = marked.indexOf("|");
  const text = marked.replaceAll("|", "");
  return completeDsl(text, offset).items.map(({ label }) => label);
};

describe("examples", () => {
  it.each(dslExamples)("$id reads as a net that compiles", ({ text }) => {
    const { net, diagnostics } = analyzeDsl(text);
    expect(diagnostics).toEqual([]);
    const checked = checkDefinition(net!);
    expect(checked.itemDiagnostics).toEqual([]);
    expect(checked.isValid).toBe(true);
    expect(() => compilePetrinautModel({ sdcpn: net! })).not.toThrow();
  });
});

describe("declarations", () => {
  it("reads a place with no block and one with its optional properties", () => {
    const { net, title } = analyzeDsl(`
      net "Buffers"
      place Buffer
      place BufferWithCapacity {
        capacity: 2
      }
    `);
    expect(title).toBe("Buffers");
    expect(net?.places).toEqual([
      {
        id: idOf("place", "Buffer"),
        name: "Buffer",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
      {
        id: idOf("place", "BufferWithCapacity"),
        name: "BufferWithCapacity",
        colorId: null,
        dynamicsEnabled: false,
        capacity: 2,
        x: 0,
        y: 0,
      },
    ]);
  });

  it("reads the arcs of a transition with weights and input modes", () => {
    const { net } = analyzeDsl(`
      place A
      place B
      place Gate
      place Scrap
      transition Move: 2 A, read Gate, inhibit 3 Scrap -> B, 2 A {
        guard { return true; }
      }
      transition Source: () -> A
      transition Sink: B -> ()
    `);
    const [move, source, sink] = net!.transitions;
    expect(move).toMatchObject({
      inputArcs: [
        { placeId: idOf("place", "A"), weight: 2, type: "standard" },
        { placeId: idOf("place", "Gate"), weight: 1, type: "read" },
        { placeId: idOf("place", "Scrap"), weight: 3, type: "inhibitor" },
      ],
      outputArcs: [
        { placeId: idOf("place", "B"), weight: 1 },
        { placeId: idOf("place", "A"), weight: 2 },
      ],
      lambdaType: "predicate",
      lambdaCode: "return true;",
    });
    expect(source).toMatchObject({ inputArcs: [], lambdaType: "predicate" });
    expect(sink).toMatchObject({ outputArcs: [] });
  });

  it("writes `()` for a side with no place, and no colon for no arc", () => {
    const text = `
      place A
      transition Source: () -> A
      transition Sink: A -> ()
      transition Idle: () -> ()
      transition Alone
      transition Spaced: ( ) -> A { rate: 1 }
    `;
    expect(problems(text)).toEqual([]);
    expect(
      analyzeDsl(text).net!.transitions.map(({ inputArcs, outputArcs }) => [
        inputArcs.length,
        outputArcs.length,
      ]),
    ).toEqual([
      [0, 1],
      [1, 0],
      [0, 0],
      [0, 0],
      [0, 1],
    ]);
  });

  it("reads places that go on over the next lines", () => {
    const text = `
      place A
      place B
      place C
      transition Wide:
        2 A, read B, // the gate
        C
        -> A,
           B
      {
        rate: 1
      }
      transition Next: A ->
        B
    `;
    expect(problems(text)).toEqual([]);
    const [wide, next] = analyzeDsl(text).net!.transitions;
    expect(wide!.inputArcs).toHaveLength(3);
    expect(wide!.outputArcs).toHaveLength(2);
    expect(wide!.lambdaCode).toBe("return 1;");
    expect(next!.outputArcs).toHaveLength(1);
  });

  it("takes a rate as a number or as a function body", () => {
    const { net } = analyzeDsl(`
      place A
      transition Fast: () -> A { rate: 2.5 }
      transition Slow: () -> A
      {
        rate {
          const base = 0.5;
          return base / 2;
        }
      }
    `);
    expect(net!.transitions.map((transition) => transition.lambdaCode)).toEqual(
      ["return 2.5;", "const base = 0.5;\nreturn base / 2;"],
    );
    expect(net!.transitions[0]!.lambdaType).toBe("stochastic");
  });

  it("keeps the lines of a template literal as a function body writes them", () => {
    /** The lines of the rate the net keeps for a transition whose `rate` is written with the lines of `body`. */
    const keptOf = (body: string[], lineEnd = "\n") =>
      analyzeDsl(
        [
          "place A",
          "transition Slow: () -> A {",
          "  rate {",
          ...body,
          "  }",
          "}",
          "",
        ].join(lineEnd),
      ).net!.transitions[0]!.lambdaCode.split("\n");

    // The lines of code lose the four spaces they share. A line inside the
    // template keeps its indentation, shorter or longer, and a line that
    // ends inside it keeps the spaces that end it.
    expect(
      keptOf([
        "    const note = `one  ",
        " two",
        "   ",
        "      three`;",
        "    return note.length;  ",
      ]),
    ).toEqual([
      "const note = `one  ",
      " two",
      "   ",
      "      three`;",
      "return note.length;",
    ]);

    // What stands in `${…}` is code again, and a template inside it is not.
    expect(
      keptOf([
        "    return `a ${",
        "        input.A.length  ",
        "    } b`.length;",
      ]),
    ).toEqual(["return `a ${", "    input.A.length", "} b`.length;"]);
    expect(keptOf(["    return `a ${ `b  ", "  c` } d`.length;"])).toEqual([
      "return `a ${ `b  ",
      "  c` } d`.length;",
    ]);

    // A backslash takes the line end and leaves the next line in the template.
    expect(keptOf(["    return `a \\", "      b`.length;"])).toEqual([
      "return `a \\",
      "      b`.length;",
    ]);

    // A backtick in a text or in a comment opens no template.
    expect(
      keptOf([
        '    const tick = "`"; // a ` in a comment',
        "      return tick.length;",
      ]),
    ).toEqual([
      'const tick = "`"; // a ` in a comment',
      "  return tick.length;",
    ]);

    // `\r\n` ends a line as `\n` does. Inside the template a `\r` before
    // it is one more line end, as TypeScript reads it.
    expect(keptOf(["    return `a  ", "  b`.length;  "], "\r\n")).toEqual([
      "return `a  ",
      "  b`.length;",
    ]);
    expect(keptOf(["    return `a\r", "  b`.length;\r"], "\r\n")).toEqual([
      "return `a",
      "",
      "  b`.length;",
    ]);
  });

  it("writes a number by its value where the net keeps code", () => {
    const { net } = analyzeDsl(`
      parameter speed = 1
      place A
      transition Fast: () -> A { rate: 010 }
      scenario Day {
        A = 007
        speed = 2.50
      }
    `);
    expect(net!.transitions[0]!.lambdaCode).toBe("return 10;");
    expect(net!.scenarios![0]).toMatchObject({
      parameterOverrides: { [idOf("parameter", "speed")]: "2.5" },
      initialState: { content: { [idOf("place", "A")]: "7" } },
    });
  });

  it("infers the type of a parameter and takes one from its line", () => {
    const { net } = analyzeDsl(`
      parameter rate = 0.5
      parameter retries: Integer = 3 { title: "Retries" }
      parameter enabled = true
    `);
    expect(net!.parameters).toEqual([
      {
        id: idOf("parameter", "rate"),
        name: "rate",
        type: "real",
        defaultValue: "0.5",
      },
      {
        id: idOf("parameter", "retries"),
        name: "retries",
        title: "Retries",
        type: "integer",
        defaultValue: "3",
      },
      {
        id: idOf("parameter", "enabled"),
        name: "enabled",
        type: "boolean",
        defaultValue: "true",
      },
    ]);
  });

  it("writes a metric with its expression", () => {
    const { net } = analyzeDsl(`
      place Queue
      metric Backlog = Queue * 2 { description: "Twice the queue." }
      constraint Bounded = ALWAYS(Backlog < 10)
    `);
    expect(net!.metrics).toEqual([
      {
        id: idOf("metric", "Backlog"),
        name: "Backlog",
        description: "Twice the queue.",
        expression: "Queue * 2",
      },
    ]);
    expect(net!.constraints).toEqual([
      {
        id: idOf("constraint", "Bounded"),
        name: "Bounded",
        expression: "ALWAYS(Backlog < 10)",
      },
    ]);
  });

  it("gives each object its name, the id its kind and its name give, and a title where the text writes one", () => {
    const text = `
      type Ticket [title: "Support ticket"] { age: Real }
      parameter arrival_rate = 2 { title: "Tickets per hour" }
      place Inbox: Ticket {
        title: "Tickets waiting"
      }
      place Archive: Ticket {
        title: "  "
      }
      transition Arrive: () -> Inbox {
        title: "A ticket arrives"
        rate { return parameters.arrival_rate; }
        kernel { return { Inbox: [{ age: 0 }] }; }
      }
      metric Backlog = Inbox {
        title: "Open tickets"
      }
      constraint Bounded = ALWAYS(Backlog < 10) {
        title: "The backlog stays small"
      }
      scenario Monday {
        title: "A quiet Monday"
        arrival_rate = 1
      }
    `;
    const { net, diagnostics } = analyzeDsl(text);
    expect(diagnostics).toEqual([]);
    const labelled = (entities: { name: string; title?: string }[] = []) =>
      entities.map(({ name, title }) => [name, title]);
    expect(labelled(net!.types)).toEqual([["Ticket", "Support ticket"]]);
    expect(labelled(net!.parameters)).toEqual([
      ["arrival_rate", "Tickets per hour"],
    ]);
    // A title of spaces alone is no title.
    expect(labelled(net!.places)).toEqual([
      ["Inbox", "Tickets waiting"],
      ["Archive", undefined],
    ]);
    expect(net!.places[1]).not.toHaveProperty("title");
    expect(labelled(net!.transitions)).toEqual([
      ["Arrive", "A ticket arrives"],
    ]);
    expect(labelled(net!.metrics)).toEqual([["Backlog", "Open tickets"]]);
    expect(labelled(net!.constraints)).toEqual([
      ["Bounded", "The backlog stays small"],
    ]);
    expect(labelled(net!.scenarios)).toEqual([["Monday", "A quiet Monday"]]);

    // What refers to an object holds its id.
    const [inbox] = net!.places;
    expect(inbox!.id).toBe(idOf("place", "Inbox"));
    expect(inbox!.colorId).toBe(net!.types[0]!.id);
    expect(net!.transitions[0]!.outputArcs[0]!.placeId).toBe(inbox!.id);
    expect(net!.scenarios![0]!.parameterOverrides).toEqual({
      [net!.parameters[0]!.id]: "1",
    });

    // The same text builds the same ids, and an object keeps its id while
    // its name stands.
    expect(analyzeDsl(text).net).toEqual(net);
    const renamed = analyzeDsl(text.replaceAll("Inbox", "Queue")).net!;
    expect(renamed.places[0]!.id).toBe(idOf("place", "Queue"));
    expect(renamed.places[1]!.id).toBe(net!.places[1]!.id);
    expect(renamed.types[0]!.id).toBe(net!.types[0]!.id);
  });

  it("reads the token type of a place after the colon of its line", () => {
    const { net, diagnostics } = analyzeDsl(`
      type Ticket { age: Real }
      place Inbox: Ticket {
        description: "Tickets nobody has picked up yet."
      }
      place Done: Ticket
    `);
    expect(diagnostics).toEqual([]);
    expect(net!.places).toEqual([
      {
        id: idOf("place", "Inbox"),
        name: "Inbox",
        description: "Tickets nobody has picked up yet.",
        colorId: idOf("type", "Ticket"),
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
      {
        id: idOf("place", "Done"),
        name: "Done",
        colorId: idOf("type", "Ticket"),
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ]);
  });

  it("reads differential equations and the dynamics of a place", () => {
    const { net, diagnostics } = analyzeDsl(`
      type Body { x: Real, vx: Real, mass: Real }
      parameter g = 35
      dynamics Motion: Body {
        derivative { return { x: token.vx }; }
      }
      dynamics Gravity: Body {
        arity: 2
        derivative: {
          const [a, b] = tokens;
          return [{ vx: parameters.g * b.mass }, { vx: -parameters.g * a.mass }];
        }
      }
      place Space: Body {
        dynamics: Motion, Gravity
      }
      place Parked: Body
    `);
    expect(diagnostics).toEqual([]);
    expect(net!.differentialEquations).toEqual([
      {
        id: idOf("differentialEquation", "Motion"),
        name: "Motion",
        colorId: idOf("type", "Body"),
        code: "return { x: token.vx };",
        arity: 1,
      },
      {
        id: idOf("differentialEquation", "Gravity"),
        name: "Gravity",
        colorId: idOf("type", "Body"),
        code: "const [a, b] = tokens;\nreturn [{ vx: parameters.g * b.mass }, { vx: -parameters.g * a.mass }];",
        arity: 2,
      },
    ]);
    expect(net!.places).toEqual([
      {
        id: idOf("place", "Space"),
        name: "Space",
        colorId: idOf("type", "Body"),
        dynamicsEnabled: true,
        dynamics: [
          { differentialEquationId: idOf("differentialEquation", "Motion") },
          { differentialEquationId: idOf("differentialEquation", "Gravity") },
        ],
        x: 0,
        y: 0,
      },
      {
        id: idOf("place", "Parked"),
        name: "Parked",
        colorId: idOf("type", "Body"),
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ]);
  });

  it("reads an expression between braces, over lines of its own", () => {
    const text = `
      place Waiting
      place Served
      metric Share = { RATIO(Served, Waiting + Served) }
      metric Longest = {
        MAX(
          Waiting, // the queue
          Served
        )
      } {
        description: "The larger of the two."
      }
      constraint Calm = {
        ALWAYS(Waiting <= 8)
      }
    `;
    const { net, diagnostics } = analyzeDsl(text);
    expect(diagnostics).toEqual([]);
    expect(
      net!.metrics!.map(({ name, description }) => [name, description]),
    ).toEqual([
      ["Share", undefined],
      ["Longest", "The larger of the two."],
    ]);
    expect(net!.metrics![1]!.expression).toBe(
      ["MAX(", "  Waiting,", "  Served", ")"].join("\n"),
    );
    expect(net!.constraints).toEqual([
      {
        id: idOf("constraint", "Calm"),
        name: "Calm",
        expression: "ALWAYS(Waiting <= 8)",
      },
    ]);
    const share = parseDsl(text).document.declarations[2];
    const expression = share?.kind === "metric" ? share.expression : null;
    expect(text.slice(expression!.from, expression!.to)).toBe(
      "RATIO(Served, Waiting + Served)",
    );
  });

  it("reads the tokens of a typed place in the order of its dimensions", () => {
    const { net } = analyzeDsl(`
      type Job { size: Integer, urgent: Boolean }
      parameter speed = 1
      place Queue: Job
      place Idle
      scenario Busy {
        title: "Busy day"
        Queue = [{ urgent: true, size: 3 }, { size: 1, urgent: false }]
        Idle = 2
        speed = 4
      }
    `);
    expect(net!.scenarios).toEqual([
      {
        id: idOf("scenario", "Busy"),
        name: "Busy",
        title: "Busy day",
        scenarioParameters: [],
        parameterOverrides: { [idOf("parameter", "speed")]: "4" },
        initialState: {
          type: "per_place",
          content: {
            [idOf("place", "Queue")]: [
              [3, true],
              [1, false],
            ],
            [idOf("place", "Idle")]: "2",
          },
        },
      },
    ]);
  });
});

describe("diagnostics", () => {
  it("keeps the net while only an expression does not check", () => {
    const text = "place Queue\nmetric Load = Queu + 1\n";
    const { net, diagnostics } = analyzeDsl(text);
    expect(net).not.toBeNull();
    expect(diagnostics).toHaveLength(1);
    expect(text.slice(diagnostics[0]!.from, diagnostics[0]!.to)).toBe("Queu");
  });

  it("gives no net while the text does not hold together", () => {
    expect(analyzeDsl("place Queue\nplace Queue\n").net).toBeNull();
    expect(analyzeDsl("place Queue {\n").net).toBeNull();
  });

  it("points at what it cannot read", () => {
    expect(
      problems(`
        place queue
        place Buffer capacity: 2
        place Store { size: 3 }
        place Store
        transition Move: Store -> Missing {
          rate: 1
          guard { return true; }
        }
        transition Typo { rat 0.5 }
        hello world
      `),
    ).toEqual([
      {
        at: "queue",
        message: expect.stringContaining("PascalCase") as string,
      },
      {
        at: "capacity: 2",
        message:
          "This is not read on the line of a place. Its block opens with `{`, as in `place Buffer { … }`.",
      },
      {
        at: "Store",
        message:
          "`Store` is declared 2 times. Every name of a net is unique, whatever it names.",
      },
      {
        at: "size",
        message:
          "`size` is not a property of a place. A place takes `dynamics`, `capacity`, `title` and `description`.",
      },
      {
        at: "Store",
        message:
          "`Store` is declared 2 times. Every name of a net is unique, whatever it names.",
      },
      { at: "Missing", message: "No place is called `Missing`." },
      {
        at: "guard",
        message:
          "A transition has a `rate` or a `guard`, and this one has both.",
      },
      {
        at: "rat",
        message:
          "`rat` is not a property of a transition. A transition takes `rate`, `guard`, `kernel`, `title` and `description`.",
      },
      {
        at: "hello world",
        message:
          "A line here starts a declaration: `net`, `type`, `parameter`, `dynamics`, `place`, `transition`, `metric`, `constraint` and `scenario`.",
      },
    ]);
  });

  it("reads the properties of a token type in brackets and its dimensions in its block", () => {
    const { net, diagnostics } = analyzeDsl(`
      type Signal
      type Alarm [color: #ef4444]
      type Ticket [color: #125ef7, description: "A request, with its age."] {
        age: Real
        urgent: Boolean
        name: String
        owner: Uuid
      }
      type Job
      {
        size: Integer // in units
      }
    `);
    expect(diagnostics).toEqual([]);
    expect(net!.types).toEqual([
      {
        id: idOf("type", "Signal"),
        name: "Signal",
        iconSlug: "circle",
        displayColor: "#3b82f6",
        elements: [],
      },
      {
        id: idOf("type", "Alarm"),
        name: "Alarm",
        iconSlug: "circle",
        displayColor: "#ef4444",
        elements: [],
      },
      {
        id: idOf("type", "Ticket"),
        name: "Ticket",
        description: "A request, with its age.",
        iconSlug: "circle",
        displayColor: "#125ef7",
        elements: [
          { id: dimensionIdOf("Ticket", "age"), name: "age", type: "real" },
          {
            id: dimensionIdOf("Ticket", "urgent"),
            name: "urgent",
            type: "boolean",
          },
          { id: dimensionIdOf("Ticket", "name"), name: "name", type: "string" },
          { id: dimensionIdOf("Ticket", "owner"), name: "owner", type: "uuid" },
        ],
      },
      {
        id: idOf("type", "Job"),
        name: "Job",
        iconSlug: "circle",
        displayColor: "#ef4444",
        elements: [
          { id: dimensionIdOf("Job", "size"), name: "size", type: "integer" },
        ],
      },
    ]);
  });

  it("checks the dimensions a token type writes in its block", () => {
    expect(
      problems(`
        type Old {
          age: real
          size Integer
          wait:
        }
      `),
    ).toEqual([
      {
        at: "real",
        message:
          "`real` is not a type of dimension. A dimension is `Real`, `Integer`, `Boolean`, `Uuid` and `String`.",
      },
      {
        at: "size",
        message: "A dimension is written `name: Type`, as in `size: Real`.",
      },
      {
        at: "wait",
        message: "A dimension is written `name: Type`, as in `wait: Real`.",
      },
    ]);
  });

  it("checks what stands between the brackets of a token type", () => {
    expect(
      problems(
        [
          'type A [color: "#125ef7"]',
          "type B [color: #12f]",
          "type C [shape: round, color #125ef7]",
          'type D [color: #125ef7 description: "Two"]',
          "type E [color: #125ef7, color: #000000]",
          "type F [color: #125ef7",
          "place P",
        ].join("\n"),
      ),
    ).toEqual([
      {
        at: "color",
        message: "`color` takes a color written `#rrggbb`, as in `#3b82f6`.",
      },
      {
        at: "color",
        message: "`color` takes a color written `#rrggbb`, as in `#3b82f6`.",
      },
      {
        at: "shape",
        message:
          "`shape` is not a property of a token type. A token type takes `color`, `title` and `description`.",
      },
      {
        at: "color",
        message: "`color` takes a colon before its value, as in `color: …`.",
      },
      {
        at: "d",
        message: "Two properties in square brackets are separated by `,`.",
      },
      { at: "color", message: "`color` is already set here." },
      { at: "[", message: "This `[` is not closed on its line: add `]`." },
    ]);
    expect(kindsOf("type F [color: #125ef7\nplace P\n")).toEqual([
      "type",
      "place",
    ]);
  });

  it("asks for the colon of a property", () => {
    expect(
      problems(`
        type Job { size: Integer }
        place Queue {
          capacity 2
          description "Waiting jobs."
        }
        place Store:
        transition Work: Queue -> () {
          rate 1
          guard: { return true; }
        }
      `),
    ).toEqual([
      {
        at: "capacity",
        message:
          "`capacity` takes a colon before its value, as in `capacity: …`.",
      },
      {
        at: "description",
        message:
          "`description` takes a colon before its value, as in `description: …`.",
      },
      {
        at: ":",
        message: "A type is expected after `:`, as in `place Inbox: Ticket`.",
      },
      {
        at: "rate",
        message: "`rate` takes a colon before its value, as in `rate: …`.",
      },
      {
        at: "guard",
        message:
          "A transition has a `rate` or a `guard`, and this one has both.",
      },
    ]);
  });

  it("checks a differential equation and the dynamics a place lists", () => {
    const text = `
      type Body { x: Real }
      type Ticket { age: Real }
      dynamics Drift
      dynamics Aging: Ticket { derivative { return { age: 1 }; } }
      dynamics Pull: Body {
        arity: 1.5
        derivative { return [{}, {}]; }
      }
      dynamics Lost: Nothing { derivative { return {}; } }
      dynamics Still: Body
      place Space: Body {
        dynamics: Pull, Aging, Missing, Pull,
      }
      place Plain {
        dynamics: Pull
      }
      place Empty: Body {
        dynamics:
      }
    `;
    expect(problems(text)).toEqual([
      {
        at: "Drift",
        message:
          "A differential equation names the token type it is over, as in `dynamics Drift: Body`.",
      },
      {
        at: "Drift",
        message: expect.stringContaining(
          "`Drift` has no `derivative`",
        ) as string,
      },
      {
        at: "1.5",
        message: "An arity is a whole number of tokens, from 1 to 8.",
      },
      { at: "Nothing", message: "No token type is called `Nothing`." },
      {
        at: "Still",
        message:
          "`Still` has no `derivative`: the function body that returns how fast each dimension of a token changes, as in `derivative { return { x: 1 }; }`.",
      },
      {
        at: "Aging",
        message:
          "`Aging` is over `Ticket`, and the tokens of `Space` are `Body`.",
      },
      {
        at: "Missing",
        message: "No differential equation is called `Missing`.",
      },
      { at: "Pull", message: "`Pull` is already in this list." },
      { at: ",", message: "A name is expected after this comma." },
      {
        at: "dynamics",
        message:
          "`Plain` has no token type, and dynamics change what a token carries. Name one on its line, as in `place Plain: Body`.",
      },
      {
        at: "dynamics",
        message:
          "`dynamics` takes one or more names separated by commas, as in `Motion, Gravity`.",
      },
    ]);
    // An equation couples no more tokens than the simulator takes.
    expect(
      problems("type Body { x: Real }\ndynamics Pull: Body { arity: 9 }\n"),
    ).toContainEqual({
      at: "9",
      message: "An arity is a whole number of tokens, from 1 to 8.",
    });
    // A differential equation with no body yet leaves the net standing.
    const waiting = analyzeDsl(
      "type Body { x: Real }\ndynamics Still: Body\nplace Space: Body { dynamics: Still }\n",
    );
    expect(waiting.net?.differentialEquations).toEqual([
      {
        id: idOf("differentialEquation", "Still"),
        name: "Still",
        colorId: idOf("type", "Body"),
        code: "return {};",
        arity: 1,
      },
    ]);
  });

  it("ends a brace an expression leaves open at the next declaration", () => {
    const text =
      "place A\nmetric Load = {\n  A + 1\n\nplace B\nmetric Rest = {}\n";
    expect(kindsOf(text)).toEqual(["place", "metric", "place", "metric"]);
    expect(problems(text)).toEqual([
      { at: "{", message: "This `{` is never closed." },
      {
        at: "Rest",
        message:
          "A metric is written with its expression, as in `metric Name = expression`.",
      },
    ]);
  });

  it("asks for a kernel where a transition makes tokens that carry values", () => {
    const text = `
      type Job { size: Integer }
      place Queue: Job
      transition Arrive: () -> Queue { rate: 1 }
    `;
    expect(analyzeDsl(text).net).not.toBeNull();
    expect(problems(text)).toEqual([
      {
        at: "Arrive",
        message:
          "`Arrive` puts tokens in `Queue`, and a token there carries values: a `kernel` says what each new token holds.",
      },
    ]);
  });

  it("checks what a scenario sets against the place or the parameter", () => {
    expect(
      problems(`
        type Job { size: Integer }
        parameter speed = 1
        place Queue: Job
        place Idle
        scenario Day {
          Queue = 3
          Idle = [{ size: 1 }]
          speed = true
          Nowhere = 1
          Queue = [{ size: 1 }]
        }
      `).map(({ at }) => at),
    ).toEqual(["3", "[{ size: 1 }]", "true", "Nowhere", "Queue"]);
  });

  it("refuses a dimension a token sets twice", () => {
    expect(
      problems(`
        type Job { size: Integer }
        place Queue: Job
        scenario Day {
          Queue = [{ size: 1 size: 2 }]
        }
      `),
    ).toEqual([
      { at: "size", message: "`size` is already set in this token." },
    ]);
  });

  it("says in one way that a value is not of its type", () => {
    expect(
      problems(`
        type Job { size: Integer }
        parameter retries: Integer = 1.5
        parameter speed = 1
        place Queue: Job
        scenario Day {
          speed = true
          Queue = [{ size: "big" }]
        }
      `),
    ).toEqual([
      {
        at: "1.5",
        message: "`retries` is of type Integer: it takes a value such as 0.",
      },
      {
        at: "true",
        message: "`speed` is of type Real: it takes a value such as 0.",
      },
      {
        at: '"big"',
        message: "`size` is of type Integer: it takes a value such as 0.",
      },
    ]);
  });

  it("refuses a keyword as a name, so a line that starts with one opens a declaration", () => {
    expect(
      problems("parameter net = true\nplace place\nplace Waiting\n"),
    ).toEqual([
      {
        at: "net",
        message:
          "`net` is a keyword that opens a declaration, so no parameter can take it as its name.",
      },
      {
        at: "place",
        message:
          "`place` is a keyword that opens a declaration, so no place can take it as its name.",
      },
    ]);
    // A name that starts with a keyword is a name.
    expect(
      problems(
        "parameter type2_rate = 2\nplace Waiting\nmetric Scaled = (Waiting *\n  type2_rate)\n",
      ),
    ).toEqual([]);
  });

  it("ends a block left open at the next declaration", () => {
    const text =
      "place A {\n  capacity: 3\nplace B\nscenario Start {\n  A = 1\nplace C\n";
    expect(kindsOf(text)).toEqual(["place", "place", "scenario", "place"]);
    expect(problems(text)).toEqual([
      { at: "{", message: "This `{` is never closed." },
      { at: "{", message: "This `{` is never closed." },
    ]);
    // A property written with no colon is still a property of its block.
    expect(
      problems(
        "type Body { x: Real }\ndynamics Motion: Body { derivative { return { x: 1 }; } }\nplace Space: Body {\n  dynamics Motion\n}\n",
      ),
    ).toEqual([
      {
        at: "dynamics",
        message:
          "`dynamics` takes a colon before its value, as in `dynamics: …`.",
      },
    ]);
  });

  it("leaves a token it cannot read at its closing brace or at the end of its line", () => {
    const net =
      "type Ticket { age: Real }\nplace Inbox: Ticket\nplace Agents\n";
    const missing = {
      at: "age",
      message: "`age` takes a number, a text, true or false.",
    };
    expect(
      problems(
        `${net}scenario Monday {\n  Inbox = [{ age: }]\n  Agents = 3\n}\n`,
      ),
    ).toEqual([
      { at: "{ age: }", message: "This token has no `age`." },
      missing,
    ]);
    const open = `${net}scenario Monday {\n  Inbox = [{ age:\n  Agents = 3\n}\n`;
    expect(problems(open)).toEqual([
      {
        at: "[",
        message:
          "The tokens of a place are written `[{ dimension: value }, …]`, and this list is not closed.",
      },
      { at: "{ age:", message: "This token has no `age`." },
      missing,
    ]);
    const [, , , scenario] = parseDsl(open).document.declarations;
    expect(
      scenario?.kind === "scenario" &&
        scenario.assignments.map(({ target }) => target.text),
    ).toEqual(["Inbox", "Agents"]);
  });

  it("says once what a token row leaves out, however many dimensions that is", () => {
    const dimensions = Array.from({ length: 400 }, (_, index) => `d${index}`);
    const rows = 4000;
    const text = [
      `type Wide { ${dimensions.map((name) => `${name}: Real`).join(", ")} }`,
      "place Store: Wide",
      "scenario Empty {",
      `  Store = [${Array<string>(rows).fill("{}").join(", ")}]`,
      "}",
      "",
    ].join("\n");
    const started = Date.now();
    const found = problems(text);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(found).toHaveLength(rows);
    expect(found[0]).toEqual({
      at: "{}",
      message:
        "This token has no `d0`, `d1` and `d2`, and 397 more of its dimensions.",
    });
    expect(
      problems(
        text.replace(
          /\[.*\]/u,
          `[{ ${dimensions
            .slice(2)
            .map((name) => `${name}: 1`)
            .join(", ")}, other: 1 }]`,
        ),
      ).map(({ message }) => message),
    ).toEqual([
      "This token has no `d0` and `d1`.",
      "`other` is not a dimension of the tokens of `Store`. They carry `d0`, `d1`, `d2`, `d3`, `d4` and 395 more dimensions.",
    ]);
  });

  it("reads many small token lists of one wide type without reading its dimensions for each", () => {
    const dimensions = Array.from(
      { length: 20_000 },
      (_, index) => `d${index}`,
    );
    const scenarios = 5000;
    const text = [
      `type Wide { ${dimensions.map((name) => `${name}: Real`).join(", ")} }`,
      "place Store: Wide",
      ...Array.from(
        { length: scenarios },
        (_, index) => `scenario S${index} {\n  Store = [{ other: 1 }]\n}`,
      ),
      "",
    ].join("\n");
    const started = Date.now();
    const found = problems(text);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(found).toHaveLength(2 * scenarios);
  });

  it("reads a type whose many dimensions share one long line in time that grows with the line", () => {
    const count = 60_000;
    const text = `type Wide { ${Array.from({ length: count }, (_, index) => `d${index}: Real`).join(", ")} }\n`;
    const started = Date.now();
    const [wide] = parseDsl(text).document.declarations;
    expect(Date.now() - started).toBeLessThan(3000);
    expect(wide?.kind).toBe("type");
  });

  it("does not let an open parenthesis take the next declaration", () => {
    expect(kindsOf("place A\nmetric Load = MAX(A,\nplace B\n")).toEqual([
      "place",
      "metric",
      "place",
    ]);
  });

  it("counts the braces of a function body without reading a regular expression", () => {
    const guarded = (test: string) =>
      `place A\nplace C\ntransition T: A -> C {\n  guard { return ${test}.test("x"); }\n}\nplace D\n`;
    for (const literal of ['/"/', "/[{]/"]) {
      expect(problems(guarded(literal))).toEqual([
        { at: "{", message: "This `{` is never closed." },
      ]);
    }
    expect(problems(guarded('new RegExp("[{]")'))).toEqual([]);
  });

  it("ends a text with its line, a backslash before the line end or not", () => {
    const text = 'place A {\n  title: "abc\\\n  capacity: 3\n}\n';
    expect(problems(text)).toEqual([
      { at: '"abc\\', message: 'This text is not closed: add `"`.' },
    ]);
    expect(parseDsl(text).document.declarations[0]?.properties).toHaveLength(2);
    expect(
      analyzeDsl('place A { title: "a \\"b\\" \\\\ c\\nd \\t" }\n').net
        ?.places[0]?.title,
    ).toBe('a "b" \\ c\nd t');
  });

  it("ends a quoted name with its line", () => {
    const text = 'place A\nmetric Load = A + "x\nparameter rate = 5\nplace C\n';
    expect(kindsOf(text)).toEqual(["place", "metric", "parameter", "place"]);
    expect(analyzeDsl(text).net?.parameters.map(({ name }) => name)).toEqual([
      "rate",
    ]);
  });

  it("reads a comment inside an open parenthesis as spaces", () => {
    const text =
      "place Waiting\nplace Served\nmetric Longest = MAX(\n  Waiting, // the queue\n  Served\n)\n";
    expect(problems(text)).toEqual([]);
    const metric = parseDsl(text).document.declarations[2];
    const expression = metric?.kind === "metric" ? metric.expression : null;
    expect(expression?.text).toBe(
      text
        .slice(expression!.from, expression!.to)
        .replace("// the queue", " ".repeat(12)),
    );
  });

  it("opens a block on the line of its declaration or on the next one", () => {
    expect(
      analyzeDsl("place A\n{\n  capacity: 3\n}\n").net?.places[0]?.capacity,
    ).toBe(3);
    expect(
      problems("place A\n\n// place B is gone\n{\n  capacity: 3\n}\n"),
    ).toEqual([
      {
        at: "{",
        message:
          "This block follows no declaration. A block opens on the line of its declaration, or on the next one.",
      },
    ]);
  });

  it("asks for `()` on a side left empty", () => {
    expect(
      problems(`
        place A
        place B
        transition Source: -> A
        transition Sink: A ->
        transition Open:
        transition Half: A
        transition Bare A -> B
        place C
      `),
    ).toEqual([
      {
        at: ": ->",
        message:
          "A side with no place is written `()`, as in `transition Arrive: () -> Waiting`.",
      },
      {
        at: "->",
        message:
          "A side with no place is written `()`, as in `transition Leave: Served -> ()`.",
      },
      {
        at: ":",
        message:
          "The places of a transition are expected after `:`, as in `transition Serve: Waiting -> Served`.",
      },
      {
        at: ": A",
        message:
          "`->` is expected after the places a transition takes tokens from, as in `transition Serve: Waiting -> Served`.",
      },
      {
        at: "A -> B",
        message:
          "This is not read on the line of a transition. Its block opens with `{`, as in `transition Bare { … }`.",
      },
    ]);
  });

  it("refuses a rate below zero and a comma no place follows", () => {
    expect(
      problems(`
        place A
        place B
        transition Leak: A, -> B {
          rate: -1
        }
      `),
    ).toEqual([
      { at: ",", message: "A place is expected after this comma." },
      { at: "-1", message: "A rate is a number, 0 or more." },
    ]);
  });

  it("refuses a number too large to be one, so the text gives no net", () => {
    const text = `
      parameter speed = 1e309
      parameter floor = -1e309
      place A
      transition Fast: () -> A { rate: 2e308 }
    `;
    const message =
      "A number goes from about -1.8e308 to 1.8e308, and this one is outside.";
    expect(problems(text)).toEqual([
      { at: "1e309", message },
      { at: "-1e309", message },
      { at: "2e308", message },
    ]);
    // Where a whole number is expected it is reported once, as a number.
    expect(problems("place B {\n  capacity: 1e309\n}\n")).toEqual([
      { at: "1e309", message },
    ]);
    expect(analyzeDsl(text).net).toBeNull();
    expect(
      analyzeDsl("parameter speed = 1e308\n").net?.parameters[0]?.defaultValue,
    ).toBe("1e308");
  });

  it("reports once what two open parentheses miss at one point", () => {
    expect(problems("place A\nmetric Load = MAX(A, (A\n")).toEqual([
      { at: "", message: 'Expected ")".' },
    ]);
  });

  it("keeps every diagnostic inside the text", () => {
    for (const text of [
      'net "abc\\',
      "place A\nmetric Load = A +",
      "place A\nscenario Start {\n A = [{",
    ]) {
      const { diagnostics } = analyzeDsl(text);
      expect(diagnostics.length).toBeGreaterThan(0);
      for (const { from, to } of diagnostics) {
        expect(from).toBeLessThanOrEqual(to);
        expect(to).toBeLessThanOrEqual(text.length);
      }
    }
  });

  it("answers for a text too long or too deep to follow", () => {
    const longBody = `place A\ntransition Loop: A -> A {\n  rate {\n${"    x;\n".repeat(150_000)}  }\n}\n`;
    expect(analyzeDsl(longBody).net?.transitions).toHaveLength(1);

    // The parser follows a template inside a template by calling itself.
    const deep = `place A\ntransition Loop: A -> A {\n  rate { return ${"`${".repeat(200_000)}1${"}`".repeat(200_000)}; }\n}\n`;
    expect(analyzeDsl(deep)).toMatchObject({
      net: null,
      diagnostics: [
        { message: expect.stringContaining("could not be read") as string },
      ],
    });
    expect(() => completeDsl(deep, 20)).not.toThrow();

    const deepExpression = `metric Deep = ${"(".repeat(200_000)}1${")".repeat(200_000)}\n`;
    expect(analyzeDsl(deepExpression).diagnostics).toHaveLength(1);
    expect(() => completeDsl(deepExpression, 20)).not.toThrow();
  });
});

describe("completion", () => {
  const net = `
type Job {
  size: Integer
  urgent: Boolean
}
parameter speed = 1
place Queue: Job
place Idle
`;

  it("offers the declarations on an empty line", () => {
    expect(offered(`${net}pl|`)).toEqual([
      "net",
      "type",
      "parameter",
      "dynamics",
      "place",
      "transition",
      "metric",
      "constraint",
      "scenario",
    ]);
    expect(offered(`net "N"\n|`)).not.toContain("net");
  });

  it("offers the properties a block has not set, and the type after the colon of a line", () => {
    // Dynamics need a token type, so a place with none is not offered them.
    expect(offered(`${net}place Done {\n  capacity: 2\n  |\n}`)).toEqual([
      "title",
      "description",
    ]);
    expect(offered(`${net}place Done: |`)).toEqual(["Job"]);
    expect(offered(`${net}place Done: J| {\n  capacity: 2\n}`)).toEqual([
      "Job",
    ]);
    expect(offered(`${net}dynamics Drift: |`)).toEqual(["Job"]);
    expect(offered("parameter n: | = 1")).toEqual([
      "Real",
      "Integer",
      "Boolean",
    ]);
    expect(offered(`${net}place Done |`)).toEqual([]);
  });

  it("offers the properties of a token type between its brackets, and the types of a dimension", () => {
    expect(offered("type Job [|]")).toEqual(["color", "title", "description"]);
    expect(offered("type Job [color: #10b981, |]")).toEqual([
      "title",
      "description",
    ]);
    expect(offered("type Job [color: |]")).toEqual([]);
    expect(offered('type Job [description: "Sized, |"]')).toEqual([]);
    expect(offered("type Job {\n  size: |\n}")).toEqual([
      "Real",
      "Integer",
      "Boolean",
      "Uuid",
      "String",
    ]);
    expect(offered("type Job {\n  size: In|\n}")).toContain("Integer");
    expect(offered("type Job {\n  |\n}")).toEqual([]);
  });

  it("offers places after the colon of a transition, and how an input is read", () => {
    const beforeArrow = ["Queue", "Idle", "read", "inhibit"];
    expect(offered(`${net}transition Serve: |`)).toEqual(beforeArrow);
    expect(offered(`${net}transition Serve: Queue, |`)).toEqual(beforeArrow);
    expect(offered(`${net}transition Serve:\n  Queue,\n  |`)).toEqual(
      beforeArrow,
    );
    expect(offered(`${net}transition Serve: Queue -> |`)).toEqual([
      "Queue",
      "Idle",
    ]);
    expect(offered(`${net}transition Serve: () -> Id| {\n}`)).toEqual([
      "Queue",
      "Idle",
    ]);
    // After how a place is read or its weight: the place.
    for (const before of ["read ", "2 ", "inhibit 2 "]) {
      expect(offered(`${net}transition Serve: ${before}|`)).toEqual([
        "Queue",
        "Idle",
      ]);
    }
    // After a place only a comma or the arrow can follow.
    expect(offered(`${net}transition Serve: Queue |`)).toEqual([]);
    expect(offered(`${net}transition Serve: read Queue |`)).toEqual([]);
    // Before the colon nothing is offered, and the block takes properties.
    expect(offered(`${net}transition Serve |`)).toEqual([]);
    const block = (set: string) =>
      offered(`${net}transition Serve: Queue -> Idle {\n  ${set}|\n}`);
    expect(block("")).toEqual([
      "rate",
      "guard",
      "kernel",
      "title",
      "description",
    ]);
    // A transition has a rate or a guard.
    expect(block("rate: 1\n  ")).toEqual(["kernel", "title", "description"]);
    expect(block("guard { return true; }\n  ")).toEqual([
      "kernel",
      "title",
      "description",
    ]);
  });

  it("offers the names and the functions an expression reads", () => {
    const names = offered(`${net}metric Load = |`);
    expect(names).toEqual(expect.arrayContaining(["Queue", "Idle", "speed"]));
    expect(names).toContain("AVERAGE");
    expect(names).not.toContain("ALWAYS");
    expect(offered(`${net}constraint Calm = |`)).toContain("ALWAYS");
    expect(offered(`${net}metric Load = Queue.|`)).toEqual([
      "count",
      "size",
      "urgent",
    ]);
    expect(offered(`${net}metric Load = SUM(Queue, .|)`)).toEqual([
      "size",
      "urgent",
    ]);
  });

  it("offers what a function body reads", () => {
    const body = (code: string) =>
      offered(`${net}transition Serve: Queue -> Idle {\n  rate { ${code} }\n}`);
    expect(body("return |")).toEqual(["parameters", "input"]);
    expect(body("return parameters.|")).toEqual(["speed"]);
    expect(body("return input.|")).toEqual(["Queue"]);
  });

  it("offers the equations a place can list, and what a derivative reads", () => {
    const moving = `${net}type Body { x: Real, vx: Real }
dynamics Motion: Body { derivative { return { x: token.vx }; } }
dynamics Gravity: Body { arity: 2 derivative { return [{}, {}]; } }
dynamics Wear: Job { derivative { return { size: -1 }; } }
`;
    expect(offered(`${moving}place Space: Body {\n  dynamics: |\n}`)).toEqual([
      "Motion",
      "Gravity",
    ]);
    expect(
      offered(`${moving}place Space: Body {\n  dynamics: Motion, |\n}`),
    ).toEqual(["Gravity"]);
    expect(
      offered(`${moving}place Space: Body {\n  dynamics: Motion |\n}`),
    ).toEqual([]);
    expect(offered(`${moving}place Space: Body {\n  |\n}`)).toEqual([
      "dynamics",
      "capacity",
      "title",
      "description",
    ]);
    const body = (head: string, code: string) =>
      offered(
        `${moving}dynamics Next: Body {\n  ${head}derivative { ${code} }\n}`,
      );
    expect(offered(`${moving}dynamics Next: Body {\n  |\n}`)).toEqual([
      "arity",
      "derivative",
      "title",
    ]);
    expect(body("", "return |")).toEqual(["parameters", "token"]);
    expect(body("", "return token.|")).toEqual(["x", "vx"]);
    expect(body("", "return parameters.|")).toEqual(["speed"]);
    expect(body("arity: 2\n  ", "return |")).toEqual(["parameters", "tokens"]);
  });

  it("offers the names of an expression between braces", () => {
    expect(offered(`${net}metric Load = {\n  |\n}`)).toEqual(
      expect.arrayContaining(["Queue", "Idle", "speed", "AVERAGE"]),
    );
    expect(offered(`${net}metric Load = {\n  SUM(Queue, .|)\n}`)).toEqual([
      "size",
      "urgent",
    ]);
    expect(offered(`${net}metric Load = { Queue } |`)).toEqual([]);
    expect(offered(`${net}metric Load = { Queue } {\n  |\n}`)).toEqual([
      "title",
      "description",
    ]);
  });

  it("offers nothing inside a comment", () => {
    expect(offered(`${net}transition Work {\n  // Que|\n}`)).toEqual([]);
    expect(offered(`${net}// pl|`)).toEqual([]);
  });

  it("offers what a scenario can still set", () => {
    expect(offered(`${net}scenario Day {\n  Idle = 2\n  |\n}`)).toEqual([
      "title",
      "description",
      "Queue",
      "speed",
    ]);
    // Between the brackets of a place only its tokens stand.
    expect(offered(`${net}scenario Day {\n  Queue = [\n    |\n  ]\n}`)).toEqual(
      [],
    );
    expect(
      offered(
        `${net}scenario Day {\n  Queue = [\n    {\n      |\n    }\n  ]\n}`,
      ),
    ).toEqual([]);
  });
});

describe("highlighting", () => {
  it("reads a long run of spaces after the key of a function body in linear time", () => {
    const line = `kernel${" ".repeat(20_000)}x`;
    const patterns = Object.values(dslMonarchLanguage.tokenizer).flatMap(
      (rules) => rules.map(([pattern]) => pattern),
    );
    const started = Date.now();
    for (const pattern of patterns) {
      pattern.exec(line);
    }
    // A pattern that tries every split of the run takes seconds here.
    expect(Date.now() - started).toBeLessThan(250);
  });
});
