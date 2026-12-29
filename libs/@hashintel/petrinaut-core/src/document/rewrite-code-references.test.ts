/* eslint-disable no-template-curly-in-string -- the code these tests rewrite holds template literals */
import { describe, expect, it } from "vitest";

import { rewriteCodeReferences } from "./rewrite-code-references";

const places = new Map([
  ["Queue", "Backlog"],
  ["Stage 1::In", "Stage1::In"],
]);
const parameters = new Map([["rate", "arrival_rate"]]);
const attributes = new Map([["waitTime", "wait_time"]]);
const metrics = new Map([["Backlog", "Waiting"]]);

const rewrite = (code: string) =>
  rewriteCodeReferences(code, { places, parameters, attributes }).code;
const rewriteMetrics = (code: string) =>
  rewriteCodeReferences(code, { metrics }).code;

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

  it("renames a metric read through metrics, with a dot, in brackets or in a pattern", () => {
    expect(rewriteMetrics('return metrics.Backlog + metrics["Backlog"];')).toBe(
      "return metrics.Waiting + metrics.Waiting;",
    );
    expect(rewriteMetrics("const { Backlog } = metrics; return Backlog;")).toBe(
      "const { Waiting: Backlog } = metrics; return Backlog;",
    );
  });

  it.each([
    "const metrics = { Backlog: 1 }; return metrics.Backlog > 0;",
    'const metrics = { Backlog: 1 }; return metrics["Backlog"] > 0;',
    "const metrics = { Backlog: 1 }; const { Backlog } = metrics; return Backlog;",
    "export default Lambda((metrics, parameters) => metrics.Backlog.count > 0);",
    "return input.Queue.map((metrics) => metrics.Backlog).length;",
    "const metrics = input.Queue; return metrics.Backlog > 0;",
  ])("leaves what is read off a local called metrics: %s", (code) => {
    expect(rewriteMetrics(code)).toBe(code);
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

  it("takes what is read off a local that holds a place for the place's own", () => {
    const counted = (code: string) =>
      rewriteCodeReferences(code, {
        attributes: new Map([["count", "visits"]]),
      }).code;
    const unchanged = (code: string) => expect(counted(code)).toBe(code);

    unchanged("const queue = input.Queue; return queue.count > 2;");
    unchanged("const queue = state.places.Queue; return queue?.count;");
    unchanged("const { Queue } = input; return Queue.count;");
    unchanged(
      "const queue = input.Queue; const { count } = queue; return count;",
    );
    // A token of the place is still a token.
    expect(
      counted(
        "const { Queue: queue } = input; return queue.count + queue[0].count;",
      ),
    ).toBe(
      "const { Queue: queue } = input; return queue.count + queue[0].visits;",
    );
    expect(
      counted(
        "const queue = input.Queue; return queue.map((token) => token.count);",
      ),
    ).toBe(
      "const queue = input.Queue; return queue.map((token) => token.visits);",
    );
  });

  it("takes a word for such a local only where the code binds it to nothing else", () => {
    const counted = (code: string) =>
      rewriteCodeReferences(code, {
        attributes: new Map([["count", "visits"]]),
      }).code;

    // A token, not the place.
    expect(counted("const first = input.Queue[0]; return first.count;")).toBe(
      "const first = input.Queue[0]; return first.visits;",
    );
    expect(
      counted(
        "let total = 0; for (const queue of input.Queue) { total += queue.count; } return total;",
      ),
    ).toBe(
      "let total = 0; for (const queue of input.Queue) { total += queue.visits; } return total;",
    );
    // The same word is the parameter of a function, where it is a token.
    expect(
      counted(
        "const queue = input.Queue; return queue.map((queue) => queue.count);",
      ),
    ).toBe(
      "const queue = input.Queue; return queue.map((queue) => queue.visits);",
    );
    expect(
      counted(
        "const queue = input.Queue; return queue.map(queue => queue.count);",
      ),
    ).toBe(
      "const queue = input.Queue; return queue.map(queue => queue.visits);",
    );
    // A local of a pattern that is not taken off `input` whole.
    expect(
      counted(
        "const { Queue } = input; const [queue] = Queue; return queue.count;",
      ),
    ).toBe(
      "const { Queue } = input; const [queue] = Queue; return queue.visits;",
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

  it("renames a local once where the functions that take it nest", () => {
    expect(
      rewriteCodeReferences(
        "return ({ waitTime }) => ({ waitTime }) => waitTime + 1;",
        { attributes },
      ),
    ).toEqual({
      code: "return ({ wait_time }) => ({ wait_time }) => wait_time + 1;",
      count: 3,
      read: true,
    });
    // The outer function has a local of the new name, and the inner one none.
    expect(
      rewrite(
        "return ({ waitTime }) => [wait_time, items.map(({ waitTime }) => waitTime)];",
      ),
    ).toBe(
      "return ({ waitTime }) => [wait_time, items.map(({ wait_time }) => wait_time)];",
    );
    // One rewrite for each word, however deep the functions nest.
    const depth = 1000;
    expect(
      rewriteCodeReferences(`${"({ waitTime }) => ".repeat(depth)}waitTime`, {
        attributes,
      }).count,
    ).toBe(depth + 1);
  });

  // The time to read each of these grows with its depth. Where it grows with
  // the square of the depth, this depth runs past the time a test is given.
  it.each([
    [
      "callbacks that take one name, where a local has the new name",
      (depth: number) =>
        `${"({ waitTime }) => ".repeat(depth)}wait_time + waitTime`,
      () => 0,
    ],
    [
      "parameters that default to a function",
      (depth: number) =>
        `${"(item = ".repeat(depth)}1${") => item.waitTime".repeat(depth)}`,
      (depth: number) => depth,
    ],
    [
      "patterns that take a place off input",
      (depth: number) =>
        `const ${"{ Queue: ".repeat(depth)}first${" } = input".repeat(depth)};`,
      (depth: number) => depth,
    ],
    [
      "declarations inside the default of a pattern",
      (depth: number) =>
        `${"const { Queue: first = (() => { ".repeat(depth)}return 1;${" })() } = input;".repeat(depth)}`,
      (depth: number) => depth,
    ],
  ])("reads %s nested 20 000 deep", (_, write, names) => {
    const depth = 20_000;
    const result = rewriteCodeReferences(write(depth), { places, attributes });
    expect(result.read).toBe(true);
    expect(result.count).toBe(names(depth));
  });

  it("leaves the parameters of a function as written where a local has the new name", () => {
    const code =
      "return tokens.map(({ waitTime }) => { const wait_time = 1; return waitTime + wait_time; });";
    expect(rewrite(code)).toBe(code);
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

  it("reads elements nested as deep as a visualizer nests them, and leaves deeper ones as they are", () => {
    const nested = (depth: number, attribute: string) =>
      `return ${"<g>".repeat(depth)}{tokens[0].${attribute}}${"</g>".repeat(depth)};`;
    expect(rewriteJsx(nested(200, "waitTime"))).toEqual({
      code: nested(200, "wait_time"),
      count: 1,
      read: true,
    });
    // Elements inside elements, inside expressions, and inside attributes.
    for (const code of [
      nested(100_000, "waitTime"),
      `return ${"<g>{".repeat(100_000)}tokens[0].waitTime${"}</g>".repeat(100_000)};`,
      `return ${"<g a={".repeat(100_000)}tokens[0].waitTime${"} />".repeat(100_000)};`,
    ]) {
      expect(rewriteJsx(code)).toEqual({ code, count: 0, read: false });
    }
  });

  it("reads no element in code that is not JSX", () => {
    // A type argument after an operator, which a kernel may hold.
    expect(
      rewrite("const first = <Token>input.Queue[0]; return first.waitTime;"),
    ).toBe("const first = <Token>input.Backlog[0]; return first.wait_time;");
  });
});

describe("rewriteCodeReferences in the visualizer of a net", () => {
  const rewriteVisualizer = (code: string) =>
    rewriteCodeReferences(
      code,
      { places, parameters, attributes },
      { jsx: true, readsPlaces: true },
    ).code;

  it("renames what the code reads off `places`, a pattern of it included", () => {
    expect(
      rewriteVisualizer(
        "const { Queue } = places; return <b>{Queue.count + places.Queue.count}</b>;",
      ),
    ).toBe(
      "const { Backlog: Queue } = places; return <b>{Queue.count + places.Backlog.count}</b>;",
    );
  });

  it("leaves the keys of the code's own records that match a place", () => {
    expect(
      rewriteVisualizer(
        'const labels = { Queue: "Waiting" }; return <b>{labels.Queue}{places.Queue.count}</b>;',
      ),
    ).toBe(
      'const labels = { Queue: "Waiting" }; return <b>{labels.Queue}{places.Backlog.count}</b>;',
    );
    const ownRecord =
      "const label = ({ Queue }) => Queue; return <b>{label({ Queue: 1 })}</b>;";
    expect(rewriteVisualizer(ownRecord)).toBe(ownRecord);
  });
});
