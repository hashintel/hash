/**
 * @vitest-environment jsdom
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { use, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { NotificationsContext } from "./context";
import { NotificationsKeeper, NotificationsProvider } from "./provider";

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "clipboard");
  vi.restoreAllMocks();
});

test("shows a way out only where a notification needs one", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  const Trigger = () => {
    const { addNotification } = use(NotificationsContext);

    return (
      <>
        <button
          type="button"
          onClick={() => addNotification({ message: "Simulation complete" })}
        >
          Complete
        </button>
        <button
          type="button"
          onClick={() =>
            addNotification({
              detail: "The complete elicitor failure.",
              message: "Assistant run failed",
              tone: "error",
            })
          }
        >
          Error
        </button>
      </>
    );
  };

  render(
    <NotificationsProvider>
      <Trigger />
    </NotificationsProvider>,
  );

  const toastFor = async (title: string) =>
    (await screen.findByText(title)).closest("[data-part='root']");

  fireEvent.click(screen.getByRole("button", { name: "Complete" }));
  fireEvent.click(screen.getByRole("button", { name: "Error" }));

  const complete = await toastFor("Simulation complete");
  expect(
    complete?.querySelector("[aria-label='Dismiss notification']"),
  ).toBeNull();
  expect(complete?.querySelector("[aria-label='Copy details']")).toBeNull();

  const failure = await toastFor("Assistant run failed");
  await waitFor(() =>
    expect(
      failure?.querySelector("[aria-label='Dismiss notification']"),
    ).toBeTruthy(),
  );
  const copyDetails = failure?.querySelector("[aria-label='Copy details']");
  expect(copyDetails).toBeInstanceOf(HTMLElement);

  fireEvent.click(copyDetails as HTMLElement);

  expect(writeText).toHaveBeenCalledWith("The complete elicitor failure.");
  await waitFor(() =>
    expect(failure?.querySelector("[aria-label='Copied']")).toBeTruthy(),
  );
});

test("deduplicates a notice and offers its action without stealing focus", async () => {
  const onClick = vi.fn();
  const Trigger = () => {
    const { addNotification } = use(NotificationsContext);
    return (
      <button
        type="button"
        onClick={() => {
          for (let i = 0; i < 3; i++)
            addNotification({
              id: "read-only:test",
              message: "This document is read-only.",
              tone: "neutral",
              durationMs: 4500,
              action: { label: "Make a local copy", onClick },
            });
        }}
      >
        Try editing
      </button>
    );
  };
  render(
    <NotificationsProvider>
      <Trigger />
    </NotificationsProvider>,
  );
  const trigger = screen.getByRole("button", { name: "Try editing" });
  trigger.focus();
  fireEvent.click(trigger);
  const action = await screen.findByRole("button", {
    name: "Make a local copy",
  });
  expect(screen.getAllByText("This document is read-only.")).toHaveLength(1);
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(action);
  expect(onClick).toHaveBeenCalledOnce();
  // The toast leaves after the toaster's remove delay, whose timer fires late
  // while other suites load the machine.
  await waitFor(
    () => expect(screen.queryByText("This document is read-only.")).toBeNull(),
    { timeout: 3000 },
  );
});

test("leaves no notification behind for the next editor", async () => {
  const Notify = () => {
    const { addNotification } = use(NotificationsContext);
    return (
      <button
        type="button"
        onClick={() =>
          addNotification({ message: "From the first editor", tone: "neutral" })
        }
      >
        Notify
      </button>
    );
  };
  const first = render(
    <NotificationsProvider>
      <Notify />
    </NotificationsProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Notify" }));
  await screen.findByText("From the first editor");
  first.unmount();

  render(
    <NotificationsProvider>
      <span>Second editor</span>
    </NotificationsProvider>,
  );

  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(screen.queryByText("From the first editor")).toBeNull();
});

test("a notification asked to stay until dismissed offers a way out", async () => {
  const Warn = () => {
    const { addNotification } = use(NotificationsContext);
    return (
      <button
        type="button"
        onClick={() =>
          addNotification({
            message: "Code was left as written",
            tone: "warning",
            durationMs: Infinity,
          })
        }
      >
        Warn
      </button>
    );
  };
  render(
    <NotificationsProvider>
      <Warn />
    </NotificationsProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Warn" }));

  const warning = (await screen.findByText("Code was left as written")).closest(
    "[data-part='root']",
  );
  await waitFor(() =>
    expect(
      warning?.querySelector("[aria-label='Dismiss notification']"),
    ).toBeTruthy(),
  );
});

test("a switch of net keeps the notice asked to outlive it, and no other", async () => {
  const Editor = ({ openNextNet }: { openNextNet: () => void }) => {
    const { addNotification } = use(NotificationsContext);
    return (
      <>
        <button
          type="button"
          onClick={() =>
            addNotification({
              message: "About the last net",
              tone: "neutral",
              durationMs: 60_000,
            })
          }
        >
          Notify
        </button>
        <button
          type="button"
          onClick={() => {
            openNextNet();
            // Added by the provider that the switch unmounts.
            addNotification({
              message: "About the net that opens",
              tone: "neutral",
              durationMs: 60_000,
              outlivesNetSwitch: true,
            });
          }}
        >
          Open
        </button>
      </>
    );
  };
  const Host = () => {
    const [net, setNet] = useState(0);
    return (
      <NotificationsKeeper net={`net-${net}`}>
        <NotificationsProvider key={net}>
          <Editor openNextNet={() => setNet(net + 1)} />
          <button type="button" onClick={() => setNet(net + 1)}>
            New
          </button>
          <span>Net {net}</span>
        </NotificationsProvider>
      </NotificationsKeeper>
    );
  };
  render(<Host />);

  fireEvent.click(screen.getByRole("button", { name: "Notify" }));
  await screen.findByText("About the last net");
  fireEvent.click(screen.getByRole("button", { name: "Open" }));

  await screen.findByText("Net 1");
  expect(await screen.findByText("About the net that opens")).toBeTruthy();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(screen.queryByText("About the last net")).toBeNull();
  expect(screen.getAllByText("About the net that opens")).toHaveLength(1);

  // The notice is about net 1, so it goes when that net closes.
  fireEvent.click(screen.getByRole("button", { name: "New" }));
  await screen.findByText("Net 2");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(screen.queryByText("About the net that opens")).toBeNull();
});

test("a caller that rendered in a net that has closed adds only a notice about the net that opened", async () => {
  const added: ((outlivesNetSwitch: boolean) => void)[] = [];
  const Editor = () => {
    const { addNotification } = use(NotificationsContext);
    added.push((outlivesNetSwitch) =>
      addNotification({
        message: outlivesNetSwitch ? "About the open net" : "About a past net",
        tone: "neutral",
        durationMs: 60_000,
        outlivesNetSwitch,
      }),
    );
    return null;
  };
  const Host = () => {
    const [net, setNet] = useState(0);
    return (
      <NotificationsKeeper net={`net-${net}`}>
        <NotificationsProvider key={net}>
          <Editor />
          <button type="button" onClick={() => setNet(net + 1)}>
            New
          </button>
          <span>Net {net}</span>
        </NotificationsProvider>
      </NotificationsKeeper>
    );
  };
  render(<Host />);
  const [addInFirstNet] = added;

  fireEvent.click(screen.getByRole("button", { name: "New" }));
  await screen.findByText("Net 1");
  // As an import does that ends once its net has opened.
  act(() => {
    addInFirstNet!(false);
    addInFirstNet!(true);
  });

  expect(await screen.findByText("About the open net")).toBeTruthy();
  expect(screen.queryByText("About a past net")).toBeNull();
});

test("shows one id once, whether or not it is to outlive a switch of net", async () => {
  // React reports two children of one list with the same key.
  const reported = vi.spyOn(console, "error").mockImplementation(() => {});
  const Notify = () => {
    const { addNotification } = use(NotificationsContext);
    return (
      <button
        type="button"
        onClick={() => {
          for (const outlivesNetSwitch of [false, true]) {
            addNotification({
              id: "names-changed",
              message: "3 names were changed",
              tone: "neutral",
              durationMs: 60_000,
              outlivesNetSwitch,
            });
          }
        }}
      >
        Notify
      </button>
    );
  };
  render(
    <NotificationsKeeper net="net">
      <NotificationsProvider>
        <Notify />
      </NotificationsProvider>
    </NotificationsKeeper>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Notify" }));

  await screen.findByText("3 names were changed");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(screen.getAllByText("3 names were changed")).toHaveLength(1);
  expect(reported).not.toHaveBeenCalled();
});

test("keeps the notice on screen when its id is added again, and not the later one", async () => {
  const Notify = () => {
    const { addNotification } = use(NotificationsContext);
    return (
      <button
        type="button"
        onClick={() => {
          addNotification({
            id: "code-left",
            message: "Stays until dismissed",
            tone: "warning",
            durationMs: Infinity,
            outlivesNetSwitch: true,
          });
          addNotification({
            id: "code-left",
            message: "Gone at once",
            tone: "neutral",
            durationMs: 10,
          });
        }}
      >
        Notify
      </button>
    );
  };
  render(
    <NotificationsKeeper net="net">
      <NotificationsProvider>
        <Notify />
      </NotificationsProvider>
    </NotificationsKeeper>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Notify" }));

  await screen.findByText("Stays until dismissed");
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  expect(screen.getByText("Stays until dismissed")).toBeTruthy();
  expect(screen.queryByText("Gone at once")).toBeNull();
});

test("shows the notice that outlives a switch after it, when its id was on screen", async () => {
  const Editor = ({ openNextNet }: { openNextNet: () => void }) => {
    const { addNotification } = use(NotificationsContext);
    return (
      <>
        <button
          type="button"
          onClick={() =>
            addNotification({
              id: "names",
              message: "About the last net",
              tone: "neutral",
              durationMs: 60_000,
            })
          }
        >
          Notify
        </button>
        <button
          type="button"
          onClick={() => {
            openNextNet();
            addNotification({
              id: "names",
              message: "About the net that opens",
              tone: "neutral",
              durationMs: 60_000,
              outlivesNetSwitch: true,
            });
          }}
        >
          Open
        </button>
      </>
    );
  };
  const Host = () => {
    const [net, setNet] = useState(0);
    return (
      <NotificationsKeeper net={`net-${net}`}>
        <NotificationsProvider key={net}>
          <Editor openNextNet={() => setNet(net + 1)} />
          <span>Net {net}</span>
        </NotificationsProvider>
      </NotificationsKeeper>
    );
  };
  render(<Host />);

  fireEvent.click(screen.getByRole("button", { name: "Notify" }));
  await screen.findByText("About the last net");
  fireEvent.click(screen.getByRole("button", { name: "Open" }));

  await screen.findByText("Net 1");
  expect(await screen.findByText("About the net that opens")).toBeTruthy();
  expect(screen.queryByText("About the last net")).toBeNull();
});

test("without a keeper, a notice asked to outlive a switch is still shown", async () => {
  const Notify = () => {
    const { addNotification } = use(NotificationsContext);
    return (
      <button
        type="button"
        onClick={() =>
          addNotification({
            message: "About the net that opens",
            tone: "neutral",
            outlivesNetSwitch: true,
          })
        }
      >
        Notify
      </button>
    );
  };
  render(
    <NotificationsProvider>
      <Notify />
    </NotificationsProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Notify" }));

  expect(await screen.findByText("About the net that opens")).toBeTruthy();
});
