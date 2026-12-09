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
      <NotificationsKeeper>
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
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  expect(screen.queryByText("About the last net")).toBeNull();
  expect(screen.getAllByText("About the net that opens")).toHaveLength(1);
});

test("shows one id once when it is given to both holders", async () => {
  // React reports two children of one list with the same key here.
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
    <NotificationsKeeper>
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
