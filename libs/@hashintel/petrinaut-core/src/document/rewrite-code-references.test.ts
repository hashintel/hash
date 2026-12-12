/* eslint-disable no-template-curly-in-string -- the code these tests rewrite holds template literals */
import { describe, expect, it } from "vitest";

import { rewriteCodeReferences } from "./rewrite-code-references";

const places = new Map([
  ["Queue", "Backlog"],
  ["Stage 1::In", "Stage1::In"],
]);
const parameters = new Map([["rate", "arrival_rate"]]);
const attributes = new Map([["waitTime", "wait_time"]]);

const rewrite = (code: string) =>
  rewriteCodeReferences(code, { places, parameters, attributes }).code;

describe("rewriteCodeReferences", () => {
  it("renames a place read through input, with a dot or in brackets", () => {
    expect(rewrite("return input.Queue[0].priority > 2;")).toBe(
      "return input.Backlog[0].priority > 2;",
    );
    expect(rewrite('return input["Queue"].count > 0;')).toBe(
      "return input.Backlog.count > 0;",
    );
    expect(rewrite('return input["Stage 1::In"].count;')).toBe(
      'return input["Stage1::In"].count;',
    );
  });

  it("renames a place read through state.places, and one a kernel returns", () => {
    expect(
      rewrite("return state.places.Queue.count + state.places.Served.count;"),
    ).toBe("return state.places.Backlog.count + state.places.Served.count;");
    expect(rewrite("return { Queue: [{ waitTime: 0 }], Served: [] };")).toBe(
      "return { Backlog: [{ wait_time: 0 }], Served: [] };",
    );
  });

  it("renames a parameter read through parameters, and leaves a place of the same name", () => {
    expect(rewrite("return parameters.rate * input.rate.count;")).toBe(
      "return parameters.arrival_rate * input.rate.count;",
    );
    const sameWord = new Map([["Queue", "queue_size"]]);
    expect(
      rewriteCodeReferences("return parameters.Queue + input.Queue.count;", {
        parameters: sameWord,
      }).code,
    ).toBe("return parameters.queue_size + input.Queue.count;");
  });

  it("renames a token attribute where it is read, written and destructured", () => {
    expect(rewrite("return token.waitTime + input.Queue[0].waitTime;")).toBe(
      "return token.wait_time + input.Backlog[0].wait_time;",
    );
    expect(rewrite("const { waitTime, x } = token; return waitTime + x;")).toBe(
      "const { wait_time: waitTime, x } = token; return waitTime + x;",
    );
    expect(rewrite("const waitTime = 3; return { waitTime };")).toBe(
      "const waitTime = 3; return { wait_time: waitTime };",
    );
  });

  it("takes what is read straight off a place for the place's own, not a token attribute", () => {
    const counted = (code: string) =>
      rewriteCodeReferences(code, {
        attributes: new Map([["count", "visits"]]),
      }).code;

    expect(counted("return input.Queue.count + input.Queue[0].count;")).toBe(
      "return input.Queue.count + input.Queue[0].visits;",
    );
    expect(
      counted('return state.places["Queue"].count + input.Queue?.count;'),
    ).toBe('return state.places["Queue"].count + input.Queue?.count;');
    expect(counted("return input.Queue.map((token) => token.count);")).toBe(
      "return input.Queue.map((token) => token.visits);",
    );
    expect(counted("const { count } = input.Queue; return count;")).toBe(
      "const { count } = input.Queue; return count;",
    );
    expect(counted("const { count } = input.Queue[0]; return count;")).toBe(
      "const { visits: count } = input.Queue[0]; return count;",
    );
  });

  it("renames the local a function's parameters take off a renamed name", () => {
    // The compiler takes no `{ wait_time: waitTime }` among parameters.
    expect(
      rewrite("return tokens.map(({ waitTime, x }) => waitTime + x);"),
    ).toBe("return tokens.map(({ wait_time, x }) => wait_time + x);");
    expect(
      rewrite(
        "return tokens.map(({ waitTime }) => { const doubled = waitTime * 2; return { waitTime, doubled, late: waitTime > 3 ? waitTime : 0 }; });",
      ),
    ).toBe(
      "return tokens.map(({ wait_time }) => { const doubled = wait_time * 2; return { wait_time, doubled, late: wait_time > 3 ? wait_time : 0 }; });",
    );
    expect(
      rewrite(
        "export default Dynamics(({ waitTime }, parameters) => ({ waitTime: -parameters.rate * waitTime }));",
      ),
    ).toBe(
      "export default Dynamics(({ wait_time }, parameters) => ({ wait_time: -parameters.arrival_rate * wait_time }));",
    );
    expect(
      rewrite(
        "export default TransitionKernel(({ Queue }) => ({ Served: Queue }));",
      ),
    ).toBe(
      "export default TransitionKernel(({ Backlog }) => ({ Served: Backlog }));",
    );
    expect(
      rewrite(
        "return tokens.map(function ({ waitTime }) { return waitTime; });",
      ),
    ).toBe(
      "return tokens.map(function ({ wait_time }) { return wait_time; });",
    );
  });

  it("renames that local to the end of its function and no further", () => {
    expect(
      rewrite(
        "const waitTime = 1; return [tokens.map(({ waitTime }) => waitTime * 2), waitTime];",
      ),
    ).toBe(
      "const waitTime = 1; return [tokens.map(({ wait_time }) => wait_time * 2), waitTime];",
    );
  });

  it("leaves the parameters of a function as written where a local has the new name", () => {
    const code =
      "return tokens.map(({ waitTime }) => { const wait_time = 1; return waitTime + wait_time; });";
    expect(rewrite(code)).toBe(code);
  });

  it("renames a local once where the function around its own takes it too", () => {
    expect(
      rewriteCodeReferences(
        "return ({ Queue }) => ({ Queue }) => Queue.length;",
        { places },
      ),
    ).toEqual({
      code: "return ({ Backlog }) => ({ Backlog }) => Backlog.length;",
      count: 3,
      read: true,
    });
  });

  it("finds the pattern a closing brace ends among braces that close nothing", () => {
    expect(rewrite("} } const { rate } = parameters; return rate;")).toBe(
      "} } const { arrival_rate: rate } = parameters; return rate;",
    );
    expect(
      rewrite("const { rate } = parameters; } = parameters; return rate;"),
    ).toBe(
      "const { arrival_rate: rate } = parameters; } = parameters; return rate;",
    );
  });

  it("renames the keys of a pattern that takes names off input or parameters", () => {
    expect(
      rewrite("const { Queue, Served } = input; return Queue.count;"),
    ).toBe("const { Backlog: Queue, Served } = input; return Queue.count;");
    expect(rewrite("const { rate: r } = parameters; return r;")).toBe(
      "const { arrival_rate: r } = parameters; return r;",
    );
    // A pattern off a parameter's own value is not a pattern off `parameters`.
    expect(rewrite("const { rate } = parameters.rate;")).toBe(
      "const { rate } = parameters.arrival_rate;",
    );
  });

  it("leaves arguments, elements, comments, strings and other words alone", () => {
    const untouched = [
      "return Math.max(Queue, waitTime, rate);",
      "return [Queue, waitTime];",
      "// input.Queue is the backlog\nreturn 1;",
      'return "input.Queue";',
      "const Queue = 2; return Queue * rate;",
      "return other.input.Queue;",
      "return `${label}: input.Queue`;",
    ];
    for (const code of untouched) {
      expect(rewrite(code)).toBe(code);
    }
  });

  it("reads the expressions of a template literal, and a regular expression as one piece", () => {
    expect(
      rewrite("return `${input.Queue.count} of ${parameters.rate}`;"),
    ).toBe("return `${input.Backlog.count} of ${parameters.arrival_rate}`;");
    expect(
      rewrite("return /input.Queue/.test(name) ? input.Queue.count : 0;"),
    ).toBe("return /input.Queue/.test(name) ? input.Backlog.count : 0;");
    expect(rewrite("return input.Queue.count / parameters.rate / 2;")).toBe(
      "return input.Backlog.count / parameters.arrival_rate / 2;",
    );
  });

  it("returns the same code where nothing is renamed, and says how much it rewrote", () => {
    const code = "return input.Served.count;";
    expect(rewriteCodeReferences(code, { places })).toEqual({
      code,
      count: 0,
      read: true,
    });
    expect(
      rewriteCodeReferences("return input.Queue.count + input.Queue[0].x;", {
        places,
      }),
    ).toMatchObject({ count: 2, read: true });
  });

  it("leaves code it cannot read to its end as it is", () => {
    const code = 'return input.Queue.count + "unfinished;';
    expect(rewriteCodeReferences(code, { places })).toEqual({
      code,
      count: 0,
      read: false,
    });
  });
});

describe("rewriteCodeReferences in JSX", () => {
  const rewriteJsx = (code: string) =>
    rewriteCodeReferences(
      code,
      { places, parameters, attributes },
      { jsx: true },
    );

  it("renames what a visualizer reads, and leaves its elements as written", () => {
    const code = `export default Visualization(({ tokens, parameters }) => {
  const { waitTime } = tokens[0];
  const longest = tokens.length > 0 ? tokens[0].waitTime : 0;
  return (
    <Visualizer.Svg viewBox="0 0 100 100">
      <g className="queue">
        <circle r={waitTime} cx={parameters.rate} />
        <text x="50" y="90">
          Wait ({longest}): {waitTime}, {parameters.rate}
        </text>
      </g>
    </Visualizer.Svg>
  );
});`;

    expect(rewriteJsx(code)).toEqual({
      code: `export default Visualization(({ tokens, parameters }) => {
  const { wait_time: waitTime } = tokens[0];
  const longest = tokens.length > 0 ? tokens[0].wait_time : 0;
  return (
    <Visualizer.Svg viewBox="0 0 100 100">
      <g className="queue">
        <circle r={waitTime} cx={parameters.arrival_rate} />
        <text x="50" y="90">
          Wait ({longest}): {waitTime}, {parameters.arrival_rate}
        </text>
      </g>
    </Visualizer.Svg>
  );
});`,
      count: 4,
      read: true,
    });
  });

  it("renames the local of a callback through the elements it returns", () => {
    expect(
      rewriteJsx(
        "return <g>{tokens.map(({ waitTime }, index) => <circle key={index} r={waitTime} />)}</g>;",
      ).code,
    ).toBe(
      "return <g>{tokens.map(({ wait_time }, index) => <circle key={index} r={wait_time} />)}</g>;",
    );
  });

  it("takes a name in braces for an expression, not for the key of a record", () => {
    expect(
      rewriteJsx(
        "return <g><circle r={waitTime} /> <text>{waitTime}</text></g>;",
      ).code,
    ).toBe("return <g><circle r={waitTime} /> <text>{waitTime}</text></g>;");
  });

  it("reads the elements and the records inside an expression", () => {
    expect(
      rewriteJsx(
        "return <>{tokens.map((token) => <circle key={token.id} r={token.waitTime} style={{ waitTime }} />)}</>;",
      ).code,
    ).toBe(
      "return <>{tokens.map((token) => <circle key={token.id} r={token.wait_time} style={{ wait_time: waitTime }} />)}</>;",
    );
  });

  it("skips the text of an element, a quote and a slash included", () => {
    expect(
      rewriteJsx(
        "return <text>don't read input.Queue / km/h</text> ?? input.Queue;",
      ).code,
    ).toBe(
      "return <text>don't read input.Queue / km/h</text> ?? input.Backlog;",
    );
  });

  it("takes a `<` after a value for a comparison", () => {
    expect(
      rewriteJsx(
        "return tokens.length <parameters.rate && tokens[0].waitTime> 2;",
      ).code,
    ).toBe(
      "return tokens.length <parameters.arrival_rate && tokens[0].wait_time> 2;",
    );
  });

  it("leaves a visualizer whose element never closes as it is", () => {
    const code = "return <g>{tokens[0].waitTime};";
    expect(rewriteJsx(code)).toEqual({ code, count: 0, read: false });
  });

  it("reads elements 200 deep inside one another, and leaves deeper code as it is", () => {
    const nested = (depth: number) =>
      `return ${"<g>".repeat(depth)}{input.Queue.count}${"</g>".repeat(depth)};`;

    expect(rewriteJsx(nested(200))).toEqual({
      code: nested(200).replace("Queue", "Backlog"),
      count: 1,
      read: true,
    });
    for (const depth of [201, 20_000]) {
      const code = nested(depth);
      expect(rewriteJsx(code)).toEqual({ code, count: 0, read: false });
    }
    // An element in the expression of another, which nests as deep.
    const inExpressions = `return ${"<g>{".repeat(20_000)}input.Queue${"}</g>".repeat(20_000)};`;
    expect(rewriteJsx(inExpressions).read).toBe(false);
  });

  it("reads no element in code that is not JSX", () => {
    // A type argument after an operator, which a kernel may hold.
    expect(
      rewrite("const first = <Token>input.Queue[0]; return first.waitTime;"),
    ).toBe("const first = <Token>input.Backlog[0]; return first.wait_time;");
  });
});

describe("rewriteCodeReferences on long code", () => {
  /** Far above what each takes, and far below what reading the code once per bracket took. */
  const timeLimit = 5_000;
  const repeats = 20_000;
  const renames = { places: new Map([["x", "y"]]) };

  it(
    "finds no pattern in closing braces that close nothing",
    () => {
      const code = "} = input ".repeat(repeats);

      expect(rewriteCodeReferences(code, renames)).toEqual({
        code,
        count: 0,
        read: true,
      });
    },
    timeLimit,
  );

  it(
    "finds the end of each function in a chain of them",
    () => {
      const code = `${"(a) => ".repeat(repeats)}input.x`;

      expect(rewriteCodeReferences(code, renames)).toEqual({
        code: `${"(a) => ".repeat(repeats)}input.y`,
        count: 1,
        read: true,
      });
    },
    timeLimit,
  );

  it(
    "reads the parameters of functions that stand in the parameters of others",
    () => {
      const functions = `${"(a = ".repeat(repeats)}0${") => 0".repeat(repeats)}`;
      const patterns = `${"({ a = ".repeat(repeats)}0${" }) => 0".repeat(repeats)}`;

      for (const code of [functions, patterns]) {
        expect(rewriteCodeReferences(`${code}; input.x`, renames)).toEqual({
          code: `${code}; input.y`,
          count: 1,
          read: true,
        });
      }
    },
    timeLimit,
  );

  it(
    "renames a local once, however many functions around it take it",
    () => {
      const reads = "x, ".repeat(repeats);
      const code = `${"({ x }) => ".repeat(repeats)}[${reads}x]`;

      expect(rewriteCodeReferences(code, renames)).toEqual({
        code: `${"({ y }) => ".repeat(repeats)}[${"y, ".repeat(repeats)}y]`,
        count: 2 * repeats + 1,
        read: true,
      });
    },
    timeLimit,
  );
});
