// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { Program } from "@local/hashql";

import { enterPrincipal } from "../shared/principal-scoped-state";
import { runFrontendHashql } from "./hashql-client";
import { useHashqlProgram } from "./use-hashql-program";

vi.mock("./hashql-client", () => ({ runFrontendHashql: vi.fn() }));

const run = vi.mocked(runFrontendHashql);

interface Output {
  readonly value: string | null;
  readonly advisories: [];
}

const answer = (value: string | null) =>
  Promise.resolve<Output>({ value, advisories: [] }) as never;

/** Runs that end when the test says so, an aborted one too, as a response that has arrived does. */
const pending = () => {
  const runs: {
    readonly signal: AbortSignal;
    readonly resolve: (value: string) => void;
    readonly reject: (error: Error) => void;
  }[] = [];

  run.mockImplementation(
    (_program, _values, options) =>
      new Promise<Output>((resolve, reject) => {
        runs.push({
          signal: (options as { signal: AbortSignal }).signal,
          resolve: (value) => resolve({ value, advisories: [] }),
          reject,
        });
      }),
  );

  return runs;
};

const guestOf = (values: object) => String(Reflect.get(values, "guest"));

const { Expression } = Program;

let greetings = 0;

/** A program of its own for each test, because the hook keeps a result per J-Expr. */
const greeting = () => {
  greetings += 1;
  return Program.program(
    Expression.Structural.tuple([
      Expression.literal(`hello ${greetings}`),
      Expression.input("guest", String),
      Expression.input("now", BigInt),
    ]),
  );
};

beforeEach(() => {
  enterPrincipal("alice");
  run.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("shared run between components", async () => {
  run.mockImplementation(() => answer("first"));
  const program = greeting();

  const one = renderHook(() => useHashqlProgram(program, { guest: "alice" }));
  const other = renderHook(() => useHashqlProgram(program, { guest: "alice" }));

  await waitFor(() => expect(other.result.current.value).toBe("first"));
  expect(one.result.current).toMatchObject({ value: "first", loading: false });
  expect(run).toHaveBeenCalledTimes(1);
});

test("now at the start of each run", async () => {
  vi.useFakeTimers({ now: 1_000 });
  run.mockImplementation(() => answer("first"));
  const program = greeting();

  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }),
  );
  await act(() => vi.advanceTimersByTimeAsync(500));
  await act(() => result.current.refetch());

  expect(run.mock.calls.map(([, values]) => values)).toEqual([
    { guest: "alice", now: 1_000n },
    { guest: "alice", now: 1_500n },
  ]);
});

test("value kept while the program runs again", async () => {
  run.mockImplementation(() => answer("first"));
  const program = greeting();
  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }),
  );
  await waitFor(() => expect(result.current.value).toBe("first"));

  const runs = pending();
  act(() => {
    void result.current.refetch();
  });

  expect(result.current).toMatchObject({ value: "first", loading: true });

  await act(async () => {
    runs[0]!.resolve("second");
    await Promise.resolve();
  });
  expect(result.current).toMatchObject({ value: "second", loading: false });
});

test("refetch replaces the run under way", async () => {
  const runs = pending();
  const program = greeting();
  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }),
  );
  await waitFor(() => expect(runs).toHaveLength(1));

  act(() => {
    void result.current.refetch();
  });
  expect(runs[0]!.signal.aborted).toBe(true);

  await act(async () => {
    runs[1]!.resolve("after the write");
    runs[0]!.resolve("before the write");
    await Promise.resolve();
  });
  expect(result.current.value).toBe("after the write");
});

test("refetch rejected by its failed run", async () => {
  run.mockImplementation(() => answer("first"));
  const program = greeting();
  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }),
  );
  await waitFor(() => expect(result.current.value).toBe("first"));

  run.mockImplementation(() => Promise.reject(new Error("down")));
  await act(() => expect(result.current.refetch()).rejects.toThrow("down"));

  expect(result.current).toMatchObject({
    value: "first",
    error: new Error("down"),
    loading: false,
  });
});

test("refetch resolved once another run replaces its own", async () => {
  const runs = pending();
  const program = greeting();
  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }),
  );
  await waitFor(() => expect(runs).toHaveLength(1));

  let replaced: Promise<void> | undefined;
  act(() => {
    replaced = result.current.refetch();
    void result.current.refetch();
  });
  runs[1]!.reject(new Error("aborted"));

  await expect(replaced).resolves.toBeUndefined();
});

test("null value", async () => {
  run.mockImplementation(() => answer(null));
  const program = greeting();

  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }),
  );

  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.value).toBeNull();
});

test("separate values for other input values", async () => {
  run.mockImplementation((_, values) => answer(guestOf(values)));
  const program = greeting();

  const alice = renderHook(() => useHashqlProgram(program, { guest: "alice" }));
  const bob = renderHook(() => useHashqlProgram(program, { guest: "bob" }));

  await waitFor(() => expect(bob.result.current.value).toBe("bob"));
  expect(alice.result.current.value).toBe("alice");
});

test("abort on unmount and on new input values", async () => {
  const runs = pending();
  const program = greeting();

  const { rerender, unmount } = renderHook(
    ({ guest }) => useHashqlProgram(program, { guest }),
    { initialProps: { guest: "alice" } },
  );
  await waitFor(() => expect(runs).toHaveLength(1));

  rerender({ guest: "bob" });
  await waitFor(() => expect(runs).toHaveLength(2));
  expect(runs[0]!.signal.aborted).toBe(true);
  expect(runs[1]!.signal.aborted).toBe(false);

  unmount();
  expect(runs[1]!.signal.aborted).toBe(true);
});

test("run kept while another component uses it", async () => {
  const runs = pending();
  const program = greeting();

  const one = renderHook(() => useHashqlProgram(program, { guest: "alice" }));
  const other = renderHook(() => useHashqlProgram(program, { guest: "alice" }));
  await waitFor(() => expect(runs).toHaveLength(1));

  one.unmount();
  expect(runs[0]!.signal.aborted).toBe(false);

  await act(async () => {
    runs[0]!.resolve("first");
    await Promise.resolve();
  });
  expect(other.result.current.value).toBe("first");
});

test("refetch kept from before new input values", async () => {
  run.mockImplementation((_, values) => answer(guestOf(values)));
  const program = greeting();
  const { result, rerender } = renderHook(
    ({ guest }) => useHashqlProgram(program, { guest }),
    { initialProps: { guest: "alice" } },
  );
  await waitFor(() => expect(result.current.value).toBe("alice"));
  const refetchForAlice = result.current.refetch;

  rerender({ guest: "bob" });
  await waitFor(() => expect(result.current.value).toBe("bob"));
  run.mockClear();

  await act(() => refetchForAlice());

  expect(run).not.toHaveBeenCalled();
  expect(result.current.value).toBe("bob");
});

test("previous value until new input values have run", async () => {
  run.mockImplementation(() => answer("for alice"));
  const program = greeting();
  const { result, rerender } = renderHook(
    ({ guest, keepPrevious }) =>
      useHashqlProgram(program, { guest }, { keepPrevious }),
    { initialProps: { guest: "alice", keepPrevious: true } },
  );
  await waitFor(() => expect(result.current.value).toBe("for alice"));

  const runs = pending();
  rerender({ guest: "bob", keepPrevious: true });
  await waitFor(() => expect(runs).toHaveLength(1));
  expect(result.current).toMatchObject({ value: "for alice", loading: true });

  await act(async () => {
    runs[0]!.resolve("for bob");
    await Promise.resolve();
  });
  expect(result.current.value).toBe("for bob");

  rerender({ guest: "carol", keepPrevious: false });
  expect(result.current.value).toBeUndefined();
});

test("previous value dropped once new input values have failed", async () => {
  run.mockImplementation(() => answer("for alice"));
  const program = greeting();
  const { result, rerender } = renderHook(
    ({ guest }) => useHashqlProgram(program, { guest }, { keepPrevious: true }),
    { initialProps: { guest: "alice" } },
  );
  await waitFor(() => expect(result.current.value).toBe("for alice"));

  run.mockImplementation(() => Promise.reject(new Error("down")));
  rerender({ guest: "bob" });
  await waitFor(() => expect(result.current.error).toEqual(new Error("down")));
  expect(result.current.value).toBeUndefined();

  const runs = pending();
  act(() => {
    void result.current.refetch();
  });
  expect(result.current).toMatchObject({ value: undefined, loading: true });
  expect(runs).toHaveLength(1);
});

test("previous value dropped while failed input values run again", async () => {
  const runs = pending();
  const program = greeting();
  const { result, rerender } = renderHook(
    ({ guest }) => useHashqlProgram(program, { guest }, { keepPrevious: true }),
    { initialProps: { guest: "alice" } },
  );
  await waitFor(() => expect(runs).toHaveLength(1));
  await act(async () => {
    runs[0]!.resolve("for alice");
    await Promise.resolve();
  });

  rerender({ guest: "bob" });
  await waitFor(() => expect(runs).toHaveLength(2));
  expect(result.current.value).toBe("for alice");

  // The run starts again before React has rendered its failure.
  const { refetch } = result.current;
  await act(async () => {
    runs[1]!.reject(new Error("down"));
    await Promise.resolve();
    void refetch();
  });

  expect(result.current).toMatchObject({ value: undefined, loading: true });
});

test.each([
  { name: "ended", end: "resolve", value: "for bob" },
  { name: "failed", end: "reject", value: undefined },
] as const)(
  "previous value of input values that $name before React rendered it",
  async ({ end, value }) => {
    const runs = pending();
    const program = greeting();
    const { result, rerender } = renderHook(
      ({ guest }) =>
        useHashqlProgram(program, { guest }, { keepPrevious: true }),
      { initialProps: { guest: "alice" } },
    );
    await waitFor(() => expect(runs).toHaveLength(1));
    await act(async () => {
      runs[0]!.resolve("for alice");
      await Promise.resolve();
    });

    rerender({ guest: "bob" });
    await waitFor(() => expect(runs).toHaveLength(2));
    expect(result.current.value).toBe("for alice");

    await act(async () => {
      if (end === "resolve") {
        runs[1]!.resolve("for bob");
      } else {
        runs[1]!.reject(new Error("down"));
      }
      await Promise.resolve();
      rerender({ guest: "carol" });
    });

    expect(result.current).toMatchObject({ value, loading: true });
  },
);

test("previous value of a principal that was answered the same", async () => {
  run.mockImplementation(() => answer("same"));
  const program = greeting();
  const { result, rerender } = renderHook(
    ({ guest }) => useHashqlProgram(program, { guest }, { keepPrevious: true }),
    { initialProps: { guest: "alice" } },
  );
  await waitFor(() => expect(result.current.value).toBe("same"));

  act(() => {
    enterPrincipal("bob");
  });
  await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.current.value).toBe("same"));

  pending();
  rerender({ guest: "carol" });
  expect(result.current.value).toBe("same");
});

test("skipped program", async () => {
  const program = greeting();

  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }, { skip: true }),
  );
  await act(() => result.current.refetch());

  expect(result.current).toMatchObject({ value: undefined, loading: false });
  expect(run).not.toHaveBeenCalled();
});

test("value dropped and run again on a change of principal", async () => {
  run.mockImplementation(() => answer("for alice"));
  const program = greeting();
  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "both" }, { keepPrevious: true }),
  );
  await waitFor(() => expect(result.current.value).toBe("for alice"));

  const runs = pending();
  // eslint-disable-next-line @typescript-eslint/require-await -- the components hear of the change in a microtask
  await act(async () => {
    enterPrincipal("bob");
  });

  expect(result.current.value).toBeUndefined();
  await waitFor(() => expect(runs).toHaveLength(1));
  await act(async () => {
    runs[0]!.resolve("for bob");
    await Promise.resolve();
  });
  expect(result.current.value).toBe("for bob");
});

test("change of principal while its provider renders", async () => {
  run.mockImplementation(() => answer("for alice"));
  const program = greeting();
  const values: unknown[] = [];

  const Reader = () => {
    values.push(useHashqlProgram(program, { guest: "both" }).value);
    return null;
  };
  const Provider = ({ principal }: { readonly principal: string }) => {
    enterPrincipal(principal);
    return <Reader />;
  };

  const { rerender } = render(<Provider principal="alice" />);
  await waitFor(() => expect(values.at(-1)).toBe("for alice"));

  const errors = vi.spyOn(console, "error");
  pending();
  values.length = 0;
  rerender(<Provider principal="bob" />);
  // The components hear of the change in a microtask.
  await act(async () => {});

  expect(values).not.toContain("for alice");
  expect(errors).not.toHaveBeenCalled();
});

test("run again after a change of principal while it mounts", async () => {
  const signals: AbortSignal[] = [];
  let signedIn = "alice";
  run.mockImplementation((_program, _values, options) => {
    const { signal } = options as { signal: AbortSignal };
    signals.push(signal);
    return (
      signedIn === "alice"
        ? new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () =>
              reject(new Error("aborted")),
            );
          })
        : answer("for bob")
    ) as never;
  });
  const program = greeting();

  const Reader = () => {
    const { value, loading } = useHashqlProgram(program, { guest: "both" });
    return <span>{loading ? "loading" : String(value)}</span>;
  };
  const Provider = () => {
    const [principal, setPrincipal] = useState("alice");
    signedIn = principal;
    enterPrincipal(principal);
    useLayoutEffect(() => setPrincipal("bob"), []);
    return <Reader />;
  };

  const { container } = render(<Provider />);
  await waitFor(() => expect(container.textContent).toBe("for bob"));
  expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
});

test("run aborted on a change of principal", async () => {
  const runs = pending();
  const program = greeting();
  const { result } = renderHook(() =>
    useHashqlProgram(program, { guest: "both" }),
  );
  await waitFor(() => expect(runs).toHaveLength(1));

  act(() => {
    enterPrincipal("bob");
  });
  await waitFor(() => expect(runs).toHaveLength(2));
  expect(runs[0]!.signal.aborted).toBe(true);

  await act(async () => {
    runs[1]!.resolve("for bob");
    runs[0]!.resolve("for alice");
    await Promise.resolve();
  });
  expect(result.current.value).toBe("for bob");
});

test("no result of the previous principal", async () => {
  const runs = pending();
  const program = greeting();
  const { result, rerender } = renderHook(
    ({ skip }) => useHashqlProgram(program, { guest: "both" }, { skip }),
    { initialProps: { skip: false } },
  );
  await waitFor(() => expect(runs).toHaveLength(1));

  rerender({ skip: true });
  act(() => {
    enterPrincipal("bob");
  });
  await act(async () => {
    runs[0]!.resolve("for alice");
    await Promise.resolve();
  });

  expect(result.current.value).toBeUndefined();
});

test("poll interval", async () => {
  vi.useFakeTimers();
  run.mockImplementation(() => answer("polled"));
  const program = greeting();

  renderHook(() =>
    useHashqlProgram(program, { guest: "alice" }, { pollInterval: 1000 }),
  );
  await act(() => vi.advanceTimersByTimeAsync(2500));

  expect(run).toHaveBeenCalledTimes(3);
});
