/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  brunchTools,
  canonicalContent,
  hashProcessEditorId,
} from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  generateArcId,
  toPetrinautId,
  type SDCPN,
  type SDCPNInput,
} from "@hashintel/petrinaut-core";
import { pruningUpdateActions } from "@hashintel/petrinaut-core/ai";

import { createInBandBrowserCalls } from "../../client/tools/in-band-browser-call";
import { getInteractiveTool } from "../chat/ai-assistant-panel/interactive-tools/registry";
import {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalComponents,
  createBrunchMutationApprovalCoordinator,
  createBrunchMutationApprovalInteractiveTools,
  createBrunchMutationApprovalWidget,
  createBrunchSaveApprovalWidget,
  type BrunchHostSave,
  type ReadBrunchDocumentSaveState,
} from "./brunch-mutation-approval";
import { approvalOptionsFor } from "./brunch-mutation-approval/approval-policy";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
} from "./brunch-petrinaut-tools";

import type { ToolApprovalResponse } from "@assistant-ui/react";
import type { FlueClient } from "@flue/sdk";

vi.hoisted(() => {
  window.matchMedia = (media) => ({
    media,
    matches: false,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * The part props of a call awaiting approval, answered as the runtime answers
 * it: the chosen option resolves the coordinator's request.
 */
const awaitingApproval = (
  toolName: string,
  toolCallId: string,
  coordinator = createBrunchMutationApprovalCoordinator(),
) => ({
  toolCallId,
  result: undefined,
  status: { type: "requires-action", reason: "tool-calls" } as const,
  addResult: vi.fn(),
  approval: {
    id: toolCallId,
    options: approvalOptionsFor(toolName).map((kind) => ({ id: kind, kind })),
  },
  respondToApproval: (response: ToolApprovalResponse) => {
    const kind = approvalOptionsFor(toolName).find(
      (option) => "optionId" in response && option === response.optionId,
    );
    if (kind !== undefined) coordinator.resolve(toolCallId, kind);
    return Promise.resolve();
  },
});

const destructiveInput = {
  items: [
    { type: "place", id: "queue" },
    { type: "differentialEquation", id: "decay" },
    {
      type: "arc",
      id: generateArcId({ inputId: "place:queue", outputId: "serve" }),
    },
  ],
};

const netWith = (initial: SDCPNInput) =>
  createPetrinaut({ document: createJsonDocHandle({ initial }) }).definition;

const machinePort = {
  id: "in",
  name: "In",
  colorId: null,
  dynamicsEnabled: false,
  isPort: true,
  x: 0,
  y: 0,
};
const machine = {
  id: "machine",
  name: "Machine",
  places: [machinePort],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const instanceOfMachine = (id: string, name: string) => ({
  id,
  name,
  component: { id: "machine" },
  parameterValues: {},
  x: 0,
  y: 0,
});
/** Feed puts tokens into `M1.In`; nothing names a port of `M2`. */
const wiredNet: SDCPNInput = {
  places: [],
  transitions: [
    {
      id: "feed",
      name: "Feed",
      inputArcs: [],
      outputArcs: [
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: "m1",
            portPlaceId: "in",
          },
        },
      ],
      x: 0,
      y: 0,
    },
  ],
  components: [machine, { ...machine, id: "press", name: "Press", places: [] }],
  componentInstances: [
    instanceOfMachine("m1", "M1"),
    instanceOfMachine("m2", "M2"),
  ],
};
const unmarkPort = (update: object = { isPort: false }) => ({
  placeId: "in",
  targetComponentId: "machine",
  update,
});
const repoint = (instanceId: string) => ({
  instanceId,
  update: { component: { id: "press" } },
});
const inPortOf = (componentInstanceId: string) =>
  ({ kind: "componentPort", componentInstanceId, portPlaceId: "in" }) as const;
/** The fusion `line` makes the root place Belt and `M1.In` one place. */
const fusedNet: SDCPNInput = {
  ...wiredNet,
  places: [{ id: "belt", name: "Belt", x: 0, y: 0 }],
  fusions: [
    {
      id: "line",
      members: [{ kind: "place", placeId: "belt" }, inPortOf("m1")],
    },
  ],
};
/** Moves the fusion from `M1.In` to `M2.In`. */
const moveLine = {
  fusionId: "line",
  member: inPortOf("m1"),
  replacement: inPortOf("m2"),
};

describe("approval options", () => {
  test("a destructive edit offers Allow once, Always allow and Reject", () => {
    expect(approvalOptionsFor("deleteItemsByIds")).toEqual([
      "allow-once",
      "allow-always",
      "reject-once",
    ]);
  });

  test("a save never offers Always allow", () => {
    expect(approvalOptionsFor(brunchTools.appSaveNet)).toEqual([
      "allow-once",
      "reject-once",
    ]);
  });
});

describe("Brunch destructive edit approval", () => {
  test("covers every destructive canonical tool, the updates that can prune, and no other", () => {
    const toolNames = createBrunchMutationApprovalInteractiveTools(
      createBrunchMutationApprovalComponents(),
    ).map(({ toolName }) => toolName);
    expect(toolNames).toContain("deleteItemsByIds");
    expect(toolNames).toContain("removeArc");
    expect(toolNames).toEqual(
      expect.arrayContaining([
        ...pruningUpdateActions,
        "petrinaut_update_place",
        "petrinaut_update_component_instance",
      ]),
    );
    expect(toolNames).not.toContain("addPlace");
    expect(toolNames).not.toContain("updateTransition");
  });

  // Keyed by core's list, so an update that starts pruning needs a row here.
  const prunedRows: Record<
    (typeof pruningUpdateActions)[number],
    { input: unknown; row: string }
  > = {
    updatePlace: {
      input: unmarkPort(),
      row: "Remove arcs and fusion memberships on port — In",
    },
    updateComponentInstance: {
      input: repoint("m1"),
      row: "Remove arcs and fusion memberships on component instance — M1",
    },
  };

  test.each(pruningUpdateActions)(
    "says what an %s that prunes takes with it",
    (toolName) => {
      const ApprovalWidget = createBrunchMutationApprovalWidget(toolName);
      render(
        <ApprovalWidget
          args={prunedRows[toolName].input}
          net={netWith(wiredNet)}
          {...awaitingApproval(toolName, "update-1")}
        />,
      );

      expect(screen.getByText(prunedRows[toolName].row)).not.toBeNull();
    },
  );

  test("names a removed fusion by the place that leads it", () => {
    const ApprovalWidget = createBrunchMutationApprovalWidget("removeFusion");
    render(
      <ApprovalWidget
        args={{ fusionId: "belt" }}
        net={netWith({
          ...wiredNet,
          places: [{ id: "buffer", name: "Buffer", x: 0, y: 0 }],
          fusions: [
            {
              id: "belt",
              members: [
                { kind: "place", placeId: "buffer" },
                {
                  kind: "componentPort",
                  componentInstanceId: "m1",
                  portPlaceId: "in",
                },
              ],
            },
          ],
        })}
        {...awaitingApproval("removeFusion", "remove-1")}
      />,
    );

    expect(screen.getByText("Remove fusion — Buffer")).not.toBeNull();
  });

  test("names a removed visualizer of a net", () => {
    const ApprovalWidget = createBrunchMutationApprovalWidget(
      "removeNetVisualizer",
    );
    render(
      <ApprovalWidget
        args={{ visualizerId: "lanes" }}
        net={netWith({
          ...wiredNet,
          visualizers: [{ id: "lanes", name: "Lanes", code: "return null;" }],
        })}
        {...awaitingApproval("removeNetVisualizer", "remove-1")}
      />,
    );

    expect(screen.getByText("Remove visualizer — Lanes")).not.toBeNull();
  });

  test("names the member a fusion replacement takes out, and the one that joins", () => {
    const ApprovalWidget = createBrunchMutationApprovalWidget(
      "replaceFusionMember",
    );
    render(
      <ApprovalWidget
        args={moveLine}
        net={netWith(fusedNet)}
        {...awaitingApproval("replaceFusionMember", "replace-1")}
      />,
    );

    expect(
      screen.getByText("Replace fusion member — Belt / M1 / In with M2 / In"),
    ).not.toBeNull();
  });

  test("names a type element through its own type, never by an ID another element holds", () => {
    const colorWith = (id: string, name: string, elementName: string) => ({
      id,
      name,
      iconSlug: "circle",
      displayColor: "#000",
      elements: [{ id: "size", name: elementName, type: "real" as const }],
    });
    const net = netWith({
      places: [{ id: "priority", name: "PriorityQueue", x: 0, y: 0 }],
      transitions: [],
      types: [
        {
          ...colorWith("order", "Order", "order_size"),
          elements: [
            { id: "size", name: "order_size", type: "real" },
            { id: "priority", name: "urgency", type: "real" },
          ],
        },
        colorWith("package", "Package", "package_weight"),
      ],
    });
    const renderCard = (toolName: string, input: unknown) => {
      const ApprovalWidget = createBrunchMutationApprovalWidget(toolName);
      render(
        <ApprovalWidget
          args={input}
          net={net}
          {...awaitingApproval(toolName, toolName)}
        />,
      );
    };

    renderCard("removeTypeElement", { typeId: "order", elementId: "size" });
    renderCard("deleteItemsByIds", {
      items: [{ type: "place", id: "priority" }],
    });

    expect(
      screen.getByText("Remove type element — Order / order_size"),
    ).not.toBeNull();
    expect(screen.getByText("Remove place — PriorityQueue")).not.toBeNull();
  });

  test("names a type element inside a component through that component's types", () => {
    const net = netWith({
      places: [],
      transitions: [],
      types: [
        {
          id: "order",
          name: "Order",
          iconSlug: "circle",
          displayColor: "#000",
          elements: [{ id: "size", name: "order_size", type: "real" }],
        },
        {
          id: "part",
          name: "Part",
          iconSlug: "circle",
          displayColor: "#000",
          elements: [{ id: "size", name: "root_part_size", type: "real" }],
        },
      ],
      components: [
        {
          ...machine,
          types: [
            {
              id: "part",
              name: "Part",
              iconSlug: "circle",
              displayColor: "#000",
              elements: [{ id: "size", name: "part_size", type: "real" }],
            },
          ],
        },
      ],
    });
    const ApprovalWidget =
      createBrunchMutationApprovalWidget("removeTypeElement");
    render(
      <ApprovalWidget
        args={{
          typeId: "part",
          elementId: "size",
          targetComponentId: "machine",
        }}
        net={net}
        {...awaitingApproval("removeTypeElement", "remove-part-size")}
      />,
    );

    expect(
      screen.getByText("Remove type element — Part / part_size"),
    ).not.toBeNull();
  });

  test("renders itemized removals and resolves Allow without submitting a tool result", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const decision = coordinator.request({
      toolCallId: "delete-1",
      toolName: "deleteItemsByIds",
      signal: new AbortController().signal,
    });
    // The equation is missing from the document, so its row shows the id.
    const net = netWith({
      places: [{ id: "queue", name: "Queue", x: 0, y: 0 }],
      transitions: [
        {
          id: "serve",
          name: "Serve",
          inputArcs: [],
          outputArcs: [],
          x: 0,
          y: 0,
        },
      ],
    });
    const ApprovalWidget =
      createBrunchMutationApprovalWidget("deleteItemsByIds");
    const part = awaitingApproval("deleteItemsByIds", "delete-1", coordinator);
    render(<ApprovalWidget args={destructiveInput} net={net} {...part} />);

    expect(screen.getByText("Remove place — Queue")).not.toBeNull();
    expect(screen.getByText("Remove arc — Queue → Serve")).not.toBeNull();
    expect(
      screen.getByText(
        `Remove differential equation — ${toPetrinautId("decay")}`,
      ),
    ).not.toBeNull();
    expect(
      screen.getByText(/associated arcs or references may also be removed/iu),
    ).not.toBeNull();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Allow", "Always allow", "Deny"]);
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));

    await expect(decision).resolves.toEqual({ decision: "allow" });
    expect(part.addResult).not.toHaveBeenCalled();
  });

  test("answers through the call's approval, once, until the approval changes", () => {
    const ApprovalWidget =
      createBrunchMutationApprovalWidget("deleteItemsByIds");
    const net = netWith({ places: [], transitions: [] });
    const part = awaitingApproval("deleteItemsByIds", "delete-1");
    const respondToApproval = vi.fn(part.respondToApproval);
    const { rerender } = render(
      <ApprovalWidget
        args={destructiveInput}
        net={net}
        {...part}
        respondToApproval={respondToApproval}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Always allow" }));
    expect(respondToApproval).toHaveBeenCalledWith({
      optionId: "allow-always",
    });
    const enabled = () =>
      screen
        .getAllByRole("button")
        .map((button) => !(button as HTMLButtonElement).disabled);
    expect(enabled()).toEqual([false, false, false]);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(respondToApproval).toHaveBeenCalledTimes(1);

    rerender(
      <ApprovalWidget
        args={destructiveInput}
        net={net}
        {...part}
        approval={{ ...part.approval }}
        respondToApproval={respondToApproval}
      />,
    );
    expect(enabled()).toEqual([true, true, true]);
  });

  test.each([
    {
      how: "rejects",
      refuse: () =>
        Promise.reject(new Error("This call has no pending approval.")),
    },
    {
      how: "throws",
      refuse: () => {
        throw new Error("This call has no pending approval.");
      },
    },
  ])(
    "lets the options be chosen again, showing nothing new, and logs the refusal, when answering $how",
    async ({ refuse }) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const ApprovalWidget =
        createBrunchMutationApprovalWidget("deleteItemsByIds");
      const respondToApproval =
        vi.fn<(response: ToolApprovalResponse) => Promise<void>>(refuse);
      const { container } = render(
        <ApprovalWidget
          args={destructiveInput}
          net={netWith({ places: [], transitions: [] })}
          {...awaitingApproval("deleteItemsByIds", "delete-1")}
          respondToApproval={respondToApproval}
        />,
      );
      const shown = container.textContent;
      const enabled = () =>
        screen
          .getAllByRole("button")
          .map((button) => !(button as HTMLButtonElement).disabled);

      try {
        fireEvent.click(screen.getByRole("button", { name: "Allow" }));

        await waitFor(() => expect(enabled()).toEqual([true, true, true]));
        expect(container.textContent).toBe(shown);
        expect(logged).toHaveBeenCalledExactlyOnceWith(
          expect.stringContaining("respondToApproval"),
          new Error("This call has no pending approval."),
        );
      } finally {
        logged.mockRestore();
      }
      fireEvent.click(screen.getByRole("button", { name: "Deny" }));
      expect(respondToApproval).toHaveBeenCalledTimes(2);
      expect(respondToApproval).toHaveBeenLastCalledWith({
        optionId: "reject-once",
      });
    },
  );

  test("Always allow is scoped to one coordinator and abort revokes stale UI authority", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const first = coordinator.request({
      toolCallId: "delete-1",
      toolName: "deleteItemsByIds",
      signal: new AbortController().signal,
    });
    coordinator.resolve("delete-1", "allow-always");
    await expect(first).resolves.toEqual({ decision: "allow" });
    await expect(
      coordinator.request({
        toolCallId: "delete-2",
        toolName: "deleteItemsByIds",
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ decision: "allow" });

    const fresh = createBrunchMutationApprovalCoordinator();
    const controller = new AbortController();
    const pending = fresh.request({
      toolCallId: "delete-3",
      toolName: "deleteItemsByIds",
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).resolves.toEqual({
      decision: "deny",
      reason: "The destructive edit was stopped before approval.",
    });
    expect(fresh.resolve("delete-3", "allow-once")).toBe(false);
    expect(fresh.hasPending("delete-3")).toBe(false);
  });

  test("a save refuses Always allow: it keeps waiting and grants no standing consent", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const save = coordinator.request({
      toolCallId: "save-1",
      toolName: brunchTools.appSaveNet,
      signal: new AbortController().signal,
    });
    expect(coordinator.resolve("save-1", "allow-always")).toBe(false);
    expect(coordinator.approvalState("save-1")).toBe("awaiting");

    void coordinator.request({
      toolCallId: "remove-1",
      toolName: "removePlace",
      signal: new AbortController().signal,
    });
    expect(coordinator.hasPending("remove-1")).toBe(true);

    expect(coordinator.resolve("save-1", "allow-once")).toBe(true);
    await expect(save).resolves.toEqual({ decision: "allow" });
    coordinator.close();
  });

  test("approval state reports waiting and refused calls, not allowed ones", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const request = (
      toolCallId: string,
      signal = new AbortController().signal,
    ) => coordinator.request({ toolCallId, toolName: "removePlace", signal });

    const allowed = request("allowed");
    const denied = request("denied");
    const stopped = new AbortController();
    const aborted = request("aborted", stopped.signal);
    expect(coordinator.approvalState("denied")).toBe("awaiting");

    coordinator.resolve("allowed", "allow-once");
    coordinator.resolve("denied", "reject-once");
    stopped.abort();
    await Promise.all([allowed, denied, aborted]);
    expect(coordinator.approvalState("allowed")).toBeNull();
    expect(coordinator.approvalState("denied")).toBe("refused");
    expect(coordinator.approvalState("aborted")).toBe("refused");
    expect(coordinator.approvalState("unknown")).toBeNull();

    coordinator.close();
    await request("after-close");
    expect(coordinator.approvalState("after-close")).toBe("refused");
  });

  test("only a person's Deny is recorded as their refusal, not a stopped or closed call", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const request = (
      toolCallId: string,
      signal = new AbortController().signal,
    ) => coordinator.request({ toolCallId, toolName: "removePlace", signal });

    const allowed = request("allowed");
    const denied = request("denied");
    const stopped = new AbortController();
    const aborted = request("aborted", stopped.signal);
    const closedWhileWaiting = request("closed-while-waiting");
    expect(coordinator.refusedByPerson("denied")).toBe(false);

    coordinator.resolve("allowed", "allow-once");
    coordinator.resolve("denied", "reject-once");
    stopped.abort();
    coordinator.close();
    await Promise.all([allowed, denied, aborted, closedWhileWaiting]);
    await request("arrived-closed");

    expect(coordinator.refusedByPerson("denied")).toBe(true);
    expect(coordinator.refusedByPerson("allowed")).toBe(false);
    expect(coordinator.refusedByPerson("aborted")).toBe(false);
    expect(coordinator.refusedByPerson("closed-while-waiting")).toBe(false);
    expect(coordinator.refusedByPerson("arrived-closed")).toBe(false);
    expect(coordinator.refusedByPerson("unknown")).toBe(false);
    expect(coordinator.approvalState("closed-while-waiting")).toBe("refused");
    expect(coordinator.approvalState("arrived-closed")).toBe("refused");
  });

  test("closing stops waiting approvals and reopening accepts new ones", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const waiting = coordinator.request({
      toolCallId: "delete-1",
      toolName: "deleteItemsByIds",
      signal: new AbortController().signal,
    });
    coordinator.close();
    await expect(waiting).resolves.toEqual({
      decision: "deny",
      reason: "The destructive edit was stopped before approval.",
    });
    await expect(
      coordinator.request({
        toolCallId: "delete-2",
        toolName: "deleteItemsByIds",
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ decision: "deny" });

    coordinator.open();
    void coordinator.request({
      toolCallId: "delete-3",
      toolName: "deleteItemsByIds",
      signal: new AbortController().signal,
    });
    expect(coordinator.hasPending("delete-3")).toBe(true);
  });

  test("publishes a new pending snapshot for every change, including calls of the same tool", () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const idle = coordinator.getPendingSnapshot();
    void coordinator.request({
      toolCallId: "remove-1",
      toolName: "removePlace",
      signal: new AbortController().signal,
    });
    const waiting = coordinator.getPendingSnapshot();
    expect(waiting).not.toBe(idle);
    expect([...waiting]).toEqual(["remove-1"]);
    expect(coordinator.getPendingSnapshot()).toBe(waiting);
    void coordinator.request({
      toolCallId: "remove-2",
      toolName: "removePlace",
      signal: new AbortController().signal,
    });
    const bothWaiting = coordinator.getPendingSnapshot();
    expect(bothWaiting).not.toBe(waiting);
    expect([...bothWaiting]).toEqual(["remove-1", "remove-2"]);
    coordinator.resolve("remove-1", "reject-once");
    expect([...coordinator.getPendingSnapshot()]).toEqual(["remove-2"]);
    // An earlier snapshot never changes under a reader.
    expect([...bothWaiting]).toEqual(["remove-1", "remove-2"]);
    coordinator.close();
  });

  test("a malformed call is refused before it can wait for an approval that never renders", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const request = vi.spyOn(coordinator, "request");
    await expect(
      createBrunchMutationAdmission({
        approval: coordinator,
        readDefinition: () => undefined,
        netIsAsModelBuiltIt: () => false,
        forgetModelChange: () => {},
      })({
        toolCallId: "remove-1",
        toolName: "removePlace",
        input: {},
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  test("historical rendering cannot create approval authority", () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const ApprovalWidget =
      createBrunchMutationApprovalWidget("deleteItemsByIds");
    render(
      <ApprovalWidget
        args={destructiveInput}
        net={netWith({ places: [], transitions: [] })}
        {...awaitingApproval(
          "deleteItemsByIds",
          "historical-call",
          coordinator,
        )}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(coordinator.hasPending("historical-call")).toBe(false);
    expect(coordinator.resolve("historical-call", "allow-once")).toBe(false);
  });
});

describe("Brunch save approval card", () => {
  test("names the net and its last save, and offers only Allow and Deny", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const decision = coordinator.request({
      toolCallId: "save-1",
      toolName: brunchTools.appSaveNet,
      signal: new AbortController().signal,
    });
    const lastSavedTime = "2026-10-24T00:00:00.000Z";
    const readSaveState = vi.fn<ReadBrunchDocumentSaveState>(() => ({
      title: "Replenishment",
      lastSavedTime,
      refusal: null,
    }));
    const SaveCard = createBrunchSaveApprovalWidget(readSaveState);
    render(
      <SaveCard
        args={{ documentId: "web~net" }}
        {...awaitingApproval(brunchTools.appSaveNet, "save-1", coordinator)}
      />,
    );

    expect(readSaveState).toHaveBeenCalledWith("web~net");
    expect(
      screen.getByText("Save \u2018Replenishment\u2019 as a new version?"),
    ).not.toBeNull();
    expect(
      screen.getByText(
        /every unsaved edit in the editor, yours and the assistant/iu,
      ),
    ).not.toBeNull();
    expect(
      screen.getByText(
        `Last saved ${new Date(lastSavedTime).toLocaleString()}`,
      ),
    ).not.toBeNull();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Allow", "Deny"]);
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));

    await expect(decision).resolves.toEqual({
      decision: "deny",
      reason: "The user declined this save; nothing was saved.",
    });
  });

  test("says a save of a net that was never saved makes its first version, and offers only Allow and Deny", () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    void coordinator.request({
      toolCallId: "save-1",
      toolName: brunchTools.appSaveNet,
      signal: new AbortController().signal,
    });
    const SaveCard = createBrunchSaveApprovalWidget(() => ({
      title: "Returns",
      lastSavedTime: null,
      refusal: null,
    }));
    render(
      <SaveCard
        args={{ documentId: "web~draft" }}
        {...awaitingApproval(brunchTools.appSaveNet, "save-1", coordinator)}
      />,
    );

    expect(screen.getByText("Save \u2018Returns\u2019?")).not.toBeNull();
    expect(screen.getByText(/hasn.t been saved yet/iu)).not.toBeNull();
    expect(screen.queryByText(/as a new version/iu)).toBeNull();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Allow", "Deny"]);
  });

  test("a save that names no document is refused before it can wait for approval", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const request = vi.spyOn(coordinator, "request");
    await expect(
      createBrunchMutationAdmission({
        approval: coordinator,
        readDefinition: () => undefined,
        netIsAsModelBuiltIt: () => false,
        forgetModelChange: () => {},
        hostSave: {
          read: () => ({ title: "Net", lastSavedTime: null, refusal: null }),
          save: vi.fn<BrunchHostSave["save"]>(),
        },
      })({
        toolCallId: "save-1",
        toolName: brunchTools.appSaveNet,
        input: {},
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  test("is offered only by a host that can save", () => {
    const names = (hostSave?: BrunchHostSave) =>
      createBrunchMutationApprovalInteractiveTools(
        createBrunchMutationApprovalComponents(hostSave),
      ).map(({ toolName }) => toolName);
    expect(names()).not.toContain(brunchTools.appSaveNet);
    expect(
      names({
        read: () => ({ title: "Net", lastSavedTime: null, refusal: null }),
        save: vi.fn<BrunchHostSave["save"]>(),
      }),
    ).toContain(brunchTools.appSaveNet);
  });
});

describe("Brunch removal approval card", () => {
  test("draws a waiting call's card only while its part carries the approval, leaving the ordinary row otherwise", () => {
    const tools = createBrunchMutationApprovalInteractiveTools(
      createBrunchMutationApprovalComponents(),
    );
    const call = {
      toolName: "deleteItemsByIds",
      toolCallId: "delete-1",
      input: destructiveInput,
    };
    expect(getInteractiveTool(call, tools)).toBeUndefined();
    expect(
      getInteractiveTool(
        {
          ...call,
          approval: awaitingApproval("deleteItemsByIds", "delete-1").approval,
        },
        tools,
      ),
    ).not.toBeUndefined();
  });

  test.each([true, false])(
    "leaves the ordinary row once the call is answered, with approved %s on its part",
    (approved) => {
      const tools = createBrunchMutationApprovalInteractiveTools(
        createBrunchMutationApprovalComponents(),
      );
      expect(
        getInteractiveTool(
          {
            toolName: "deleteItemsByIds",
            toolCallId: "delete-1",
            input: destructiveInput,
            approval: { id: "delete-1", approved },
          },
          tools,
        ),
      ).toBeUndefined();
    },
  );

  test("draws a call's card from the approval its part carries, whatever calls the coordinator holds", () => {
    const tools = createBrunchMutationApprovalInteractiveTools(
      createBrunchMutationApprovalComponents(),
    );
    expect(
      getInteractiveTool(
        {
          toolName: "deleteItemsByIds",
          toolCallId: "delete-1",
          input: destructiveInput,
          approval: awaitingApproval("deleteItemsByIds", "delete-1").approval,
        },
        tools,
      ),
    ).not.toBeUndefined();
  });
});

describe("Brunch auto layout approval", () => {
  const admitLayout = (
    coordinator: ReturnType<typeof createBrunchMutationApprovalCoordinator>,
    askUserFirst: boolean,
    netIsAsModelBuiltIt = true,
  ) =>
    createBrunchMutationAdmission({
      approval: coordinator,
      readDefinition: () => undefined,
      netIsAsModelBuiltIt: () => netIsAsModelBuiltIt,
      forgetModelChange: () => {},
    })({
      toolCallId: "layout-1",
      toolName: "applyAutoLayout",
      input: { askUserFirst },
      signal: new AbortController().signal,
    });

  test("admits an auto layout the agent doesn't ask about without asking, on a net the agent built from empty", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const request = vi.spyOn(coordinator, "request");
    await expect(admitLayout(coordinator, false, true)).resolves.toEqual({
      admitted: true,
    });
    expect(request).not.toHaveBeenCalled();
  });

  test("asks before an auto layout the agent doesn't ask about on a net the agent didn't build from empty, or that has changed since", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const admission = admitLayout(coordinator, false, false);
    expect(coordinator.hasPending("layout-1")).toBe(true);
    coordinator.resolve("layout-1", "reject-once");
    await expect(admission).resolves.toEqual({
      admitted: false,
      output: {
        applied: false,
        reason: "The user declined the auto layout; nothing changed.",
      },
    });
  });

  test("asks before an ask-first auto layout even on a net the agent built from empty", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const admission = admitLayout(coordinator, true, true);
    expect(coordinator.hasPending("layout-1")).toBe(true);
    coordinator.resolve("layout-1", "allow-once");
    await expect(admission).resolves.toEqual({ admitted: true });
  });

  describe("an auto layout the agent doesn't ask about, over the real host record", () => {
    const setup = () => {
      const instance = createPetrinaut({
        document: createJsonDocHandle({
          initial: {
            places: [],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
          },
        }),
      });
      const host = createCanonicalPetrinautHostTools({
        handle: instance.handle,
        readTitle: () => "Net",
        replayReadiness: {
          status: "ready",
          replay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
        },
      });
      const coordinator = createBrunchMutationApprovalCoordinator();
      const admit = createBrunchMutationAdmission({
        approval: coordinator,
        readDefinition: () => instance.handle.doc(),
        netIsAsModelBuiltIt: host.netIsAsModelBuiltIt,
        forgetModelChange: host.forgetModelChange,
      });
      /** An applied agent change, as a held call records it. */
      const placeNamed = (name: string) => ({
        id: name.toLowerCase(),
        name,
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
        targetComponentId: null,
      });
      const agentAddsPlace = (toolCallId: string, name: string) => {
        host.mapClientToolInput({
          toolName: "addPlace",
          toolCallId,
          input: {},
        });
        instance.mutations.addPlace(placeNamed(name));
        host.clientToolResultMetadataFor(toolCallId, { applied: true });
      };
      const call = (
        toolCallId: string,
        toolName: string,
        input: unknown,
        signal = new AbortController().signal,
      ) => admit({ toolCallId, toolName, input, signal });
      /** Whether a layout with `askUserFirst: false` runs without a card. */
      const runsWithoutAsking = async (toolCallId: string) => {
        const admission = call(toolCallId, "applyAutoLayout", {
          askUserFirst: false,
        });
        const asked = coordinator.hasPending(toolCallId);
        if (asked) coordinator.resolve(toolCallId, "reject-once");
        await admission;
        return !asked;
      };
      return {
        instance,
        host,
        coordinator,
        agentAddsPlace,
        placeNamed,
        call,
        runsWithoutAsking,
      };
    };

    test("runs without asking on a net the agent built from empty, unchanged since", async () => {
      const { agentAddsPlace, runsWithoutAsking } = setup();
      agentAddsPlace("create", "Queue");
      agentAddsPlace("more", "Waiting");
      await expect(runsWithoutAsking("layout-1")).resolves.toBe(true);
    });

    test("asks when the agent's change lands on the person's own net", async () => {
      const { instance, placeNamed, agentAddsPlace, runsWithoutAsking } =
        setup();
      instance.mutations.addPlace(placeNamed("Arranged"));
      agentAddsPlace("create", "Queue");
      await expect(runsWithoutAsking("layout-1")).resolves.toBe(false);
    });

    test("asks when the person moves a node of the net the agent built", async () => {
      const { instance, agentAddsPlace, runsWithoutAsking } = setup();
      agentAddsPlace("create", "Queue");
      instance.mutations.updatePlacePosition({
        placeId: "queue",
        position: { x: 120, y: 80 },
        targetComponentId: null,
      });
      await expect(runsWithoutAsking("layout-1")).resolves.toBe(false);
    });

    test("asks after a reload, though the agent built the net before it", async () => {
      const { instance, placeNamed, agentAddsPlace, runsWithoutAsking } =
        setup();
      // A reloaded page starts with the agent's earlier net and no record.
      instance.mutations.addPlace(placeNamed("Queue"));
      agentAddsPlace("again", "Waiting");
      await expect(runsWithoutAsking("layout-1")).resolves.toBe(false);
    });

    test("after a Deny, a later auto layout the agent doesn't ask about asks, even once the agent changes the net again", async () => {
      const { host, coordinator, agentAddsPlace, call, runsWithoutAsking } =
        setup();
      agentAddsPlace("create", "Queue");
      expect(host.netIsAsModelBuiltIt()).toBe(true);

      const asked = call("layout-1", "applyAutoLayout", { askUserFirst: true });
      coordinator.resolve("layout-1", "reject-once");
      await expect(asked).resolves.toMatchObject({ admitted: false });

      await expect(runsWithoutAsking("layout-2")).resolves.toBe(false);
      agentAddsPlace("again", "Waiting");
      await expect(runsWithoutAsking("layout-3")).resolves.toBe(false);
    });

    test("a stop before approval counts as a refusal too", async () => {
      const { coordinator, agentAddsPlace, call } = setup();
      agentAddsPlace("create", "Queue");
      const stop = new AbortController();
      const asked = call(
        "layout-1",
        "applyAutoLayout",
        { askUserFirst: true },
        stop.signal,
      );
      stop.abort();
      await expect(asked).resolves.toMatchObject({ admitted: false });

      void call("layout-2", "applyAutoLayout", { askUserFirst: false });
      expect(coordinator.hasPending("layout-2")).toBe(true);
      coordinator.close();
    });

    test("a denied destructive edit leaves the agent's last change standing", async () => {
      const { host, coordinator, agentAddsPlace, call } = setup();
      agentAddsPlace("create", "Queue");
      const removal = call("remove-1", "removePlace", { placeId: "queue" });
      coordinator.resolve("remove-1", "reject-once");
      await expect(removal).resolves.toMatchObject({ admitted: false });
      expect(host.netIsAsModelBuiltIt()).toBe(true);
    });
  });

  test("asks before an ask-first auto layout, and Allow admits it", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const admission = admitLayout(coordinator, true);
    expect(coordinator.hasPending("layout-1")).toBe(true);
    coordinator.resolve("layout-1", "allow-once");
    await expect(admission).resolves.toEqual({ admitted: true });
  });

  test("a denied auto layout settles as not applied, saying nothing changed", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const admission = admitLayout(coordinator, true);
    coordinator.resolve("layout-1", "reject-once");
    await expect(admission).resolves.toEqual({
      admitted: false,
      output: {
        applied: false,
        reason: "The user declined the auto layout; nothing changed.",
      },
    });
  });

  test("a stopped auto layout settles as not applied, saying nothing changed", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const admission = admitLayout(coordinator, true);
    coordinator.close();
    await expect(admission).resolves.toEqual({
      admitted: false,
      output: {
        applied: false,
        reason: "The auto layout was stopped before approval; nothing changed.",
      },
    });
  });

  test("Always allow for destructive edits doesn't cover an ask-first auto layout", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const removal = coordinator.request({
      toolCallId: "remove-1",
      toolName: "removePlace",
      signal: new AbortController().signal,
    });
    coordinator.resolve("remove-1", "allow-always");
    await removal;
    void admitLayout(coordinator, true);
    expect(coordinator.hasPending("layout-1")).toBe(true);
    coordinator.close();
  });

  test("shows its card only while the call waits, offering only Allow and Deny", async () => {
    const coordinator = createBrunchMutationApprovalCoordinator();
    const components = createBrunchMutationApprovalComponents();
    const tools = createBrunchMutationApprovalInteractiveTools(components);
    const call = {
      toolName: "applyAutoLayout",
      toolCallId: "layout-1",
      input: { askUserFirst: true },
    };
    const part = awaitingApproval("applyAutoLayout", "layout-1", coordinator);
    // The chat puts the approval on the call's part while the coordinator
    // holds the call, and takes it off once the call is answered.
    const shownFor = (approval?: { id: string; approved?: boolean }) =>
      getInteractiveTool({ ...call, approval }, tools) !== undefined;
    expect(shownFor()).toBe(false);

    const admission = admitLayout(coordinator, true);
    expect(coordinator.hasPending("layout-1")).toBe(true);
    expect(shownFor(part.approval)).toBe(true);
    const LayoutCard = components.applyAutoLayout;
    render(<LayoutCard args={call.input} {...part} />);

    expect(
      screen.getByRole("region", { name: "Approve auto layout" }),
    ).not.toBeNull();
    expect(
      screen.getByText(/suggests running auto layout on the net/iu),
    ).not.toBeNull();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Allow", "Deny"]);
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await expect(admission).resolves.toEqual({ admitted: true });
    expect(coordinator.hasPending("layout-1")).toBe(false);
    expect(shownFor({ id: "layout-1", approved: true })).toBe(false);
  });
});

describe("Brunch destructive edit approval on in-band browser calls", () => {
  const binding = {
    conversationId: "conversation",
    documentId: "document",
  };

  const issuedCalls = (
    toolName: string,
    input: unknown,
    hostSave?: BrunchHostSave,
    /** The open document, as the admission reads it. */
    definition?: SDCPN,
  ) => {
    const posted: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (_url, init) => {
        if (init?.method === "POST") {
          posted.push(
            typeof init.body === "string" ? JSON.parse(init.body) : init.body,
          );
          return new Response(null, { status: 200 });
        }
        return Response.json({
          capability: "capability",
          binding: canonicalContent(binding),
          toolName,
          input,
        });
      }),
    );
    const coordinator = createBrunchMutationApprovalCoordinator();
    const prepareInput = vi.fn();
    const calls = createInBandBrowserCalls({
      client: Promise.resolve({
        url: "http://brunch.local/agents/petrinaut/instance",
      } as FlueClient),
      actorKey: "owner",
      binding,
      metadataFor: () => undefined,
      prepareInput,
      admit: createBrunchMutationAdmission({
        approval: coordinator,
        readDefinition: () => definition,
        netIsAsModelBuiltIt: () => false,
        forgetModelChange: () => {},
        hostSave,
      }),
      acceptsRevision: () => true,
    });
    return { calls, coordinator, posted, prepareInput };
  };

  const saveInput = { documentId: "web~net" };
  /** A host that can save, whose save state refuses with `refusal`. */
  const saveState = (refusal: string | null = null) => ({
    read: vi.fn<ReadBrunchDocumentSaveState>(() => ({
      title: "Replenishment",
      lastSavedTime: "2026-10-24T00:00:00.000Z",
      refusal,
    })),
    // The page's save, which the in-band call runs through `execute` here.
    save: vi.fn<BrunchHostSave["save"]>(),
  });
  const runSave = (
    calls: ReturnType<typeof issuedCalls>["calls"],
    execute: (issuedInput: unknown) => Promise<{ readonly output: unknown }>,
    signal = new AbortController().signal,
  ) =>
    calls.run(
      {
        toolCallId: "save-1",
        toolName: brunchTools.appSaveNet,
        input: saveInput,
        signal,
      },
      execute,
    );

  test("a declined save settles as not applied and never runs the save", async () => {
    const hostSave = saveState();
    const { calls, coordinator, posted, prepareInput } = issuedCalls(
      brunchTools.appSaveNet,
      saveInput,
      hostSave,
    );
    const execute = vi.fn(async () => ({ output: { saved: true } }));
    const run = runSave(calls, execute);
    await vi.waitFor(() => expect(coordinator.hasPending("save-1")).toBe(true));
    expect(hostSave.read).toHaveBeenCalledWith("web~net");
    coordinator.resolve("save-1", "reject-once");

    await run;
    expect(execute).not.toHaveBeenCalled();
    expect(prepareInput).not.toHaveBeenCalled();
    expect(posted).toEqual([
      expect.objectContaining({
        output: {
          status: "not-started",
          reason: "The user declined this save; nothing was saved.",
        },
      }),
    ]);
  });

  test("a save the host refuses settles as not started with its reason, before any card", async () => {
    const { calls, coordinator, posted } = issuedCalls(
      brunchTools.appSaveNet,
      saveInput,
      saveState("A save of this net is already in progress."),
    );
    const request = vi.spyOn(coordinator, "request");
    const execute = vi.fn(async () => ({ output: { saved: true } }));

    await runSave(calls, execute);
    expect(request).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(posted).toEqual([
      expect.objectContaining({
        output: {
          status: "not-started",
          reason: "A save of this net is already in progress.",
        },
      }),
    ]);
  });

  test("an allowed save runs once and reports its own result", async () => {
    const { calls, coordinator, posted, prepareInput } = issuedCalls(
      brunchTools.appSaveNet,
      saveInput,
      saveState(),
    );
    const saved = {
      status: "saved",
      decisionTime: "2026-10-24T01:00:00.000Z",
      title: "Replenishment",
      stillDirty: false,
    };
    const execute = vi.fn(async () => ({ output: saved }));
    const run = runSave(calls, execute);
    await vi.waitFor(() => expect(coordinator.hasPending("save-1")).toBe(true));
    coordinator.resolve("save-1", "allow-once");

    await run;
    expect(execute).toHaveBeenCalledExactlyOnceWith(saveInput);
    expect(prepareInput).toHaveBeenCalledOnce();
    expect(posted).toEqual([expect.objectContaining({ output: saved })]);
  });

  test("Always allow for destructive edits never admits a save without its card", async () => {
    const { calls, coordinator } = issuedCalls(
      brunchTools.appSaveNet,
      saveInput,
      saveState(),
    );
    const removal = coordinator.request({
      toolCallId: "remove-1",
      toolName: "removePlace",
      signal: new AbortController().signal,
    });
    coordinator.resolve("remove-1", "allow-always");
    await expect(removal).resolves.toEqual({ decision: "allow" });

    const execute = vi.fn(async () => ({ output: { saved: true } }));
    const run = runSave(calls, execute);
    await vi.waitFor(() => expect(coordinator.hasPending("save-1")).toBe(true));
    expect(execute).not.toHaveBeenCalled();
    coordinator.resolve("save-1", "allow-once");
    await run;
    expect(execute).toHaveBeenCalledOnce();

    // The destructive Always allow still stands.
    await expect(
      coordinator.request({
        toolCallId: "remove-2",
        toolName: "removePlace",
        signal: new AbortController().signal,
      }),
    ).resolves.toEqual({ decision: "allow" });
  });

  test("a save the conversation stops while it waits settles as stopped, not started", async () => {
    const { calls, coordinator, posted } = issuedCalls(
      brunchTools.appSaveNet,
      saveInput,
      saveState(),
    );
    const execute = vi.fn(async () => ({ output: { saved: true } }));
    const run = runSave(calls, execute);
    await vi.waitFor(() => expect(coordinator.hasPending("save-1")).toBe(true));
    coordinator.close();

    await run;
    expect(execute).not.toHaveBeenCalled();
    expect(posted).toEqual([
      expect.objectContaining({
        output: {
          status: "not-started",
          reason: "The save was stopped before approval; nothing was saved.",
        },
      }),
    ]);
  });

  test("a denied removal settles as not applied without running", async () => {
    const input = { placeId: "queue" };
    const { calls, coordinator, posted } = issuedCalls("removePlace", input);
    const execute = vi.fn(async () => ({ output: { applied: true } }));
    const run = calls.run(
      {
        toolCallId: "remove-1",
        toolName: "removePlace",
        input,
        signal: new AbortController().signal,
      },
      execute,
    );
    await vi.waitFor(() =>
      expect(coordinator.hasPending("remove-1")).toBe(true),
    );
    coordinator.resolve("remove-1", "reject-once");

    await expect(run).resolves.toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(posted).toEqual([
      expect.objectContaining({
        output: {
          applied: false,
          reason: "The user denied this destructive edit.",
        },
      }),
    ]);
  });

  test("an allowed removal runs once and reports its own result", async () => {
    const input = { placeId: "queue" };
    const { calls, coordinator, posted } = issuedCalls("removePlace", input);
    const execute = vi.fn(async () => ({
      output: { applied: true, title: "Removed place" },
    }));
    const run = calls.run(
      {
        toolCallId: "remove-1",
        toolName: "removePlace",
        input,
        signal: new AbortController().signal,
      },
      execute,
    );
    await vi.waitFor(() =>
      expect(coordinator.hasPending("remove-1")).toBe(true),
    );
    coordinator.resolve("remove-1", "allow-once");

    await run;
    expect(execute).toHaveBeenCalledOnce();
    expect(posted).toEqual([
      expect.objectContaining({
        output: { applied: true, title: "Removed place" },
      }),
    ]);
  });

  test("the host records a removal's starting revision only once it is allowed", async () => {
    const input = { placeId: "queue" };
    const denied = issuedCalls("removePlace", input);
    const deniedRun = denied.calls.run(
      {
        toolCallId: "remove-1",
        toolName: "removePlace",
        input,
        signal: new AbortController().signal,
      },
      vi.fn(async () => ({ output: { applied: true } })),
    );
    await vi.waitFor(() =>
      expect(denied.coordinator.hasPending("remove-1")).toBe(true),
    );
    expect(denied.prepareInput).not.toHaveBeenCalled();
    denied.coordinator.resolve("remove-1", "reject-once");
    await deniedRun;
    expect(denied.prepareInput).not.toHaveBeenCalled();

    const allowed = issuedCalls("removePlace", input);
    const allowedRun = allowed.calls.run(
      {
        toolCallId: "remove-2",
        toolName: "removePlace",
        input,
        signal: new AbortController().signal,
      },
      vi.fn(async () => ({ output: { applied: true } })),
    );
    await vi.waitFor(() =>
      expect(allowed.coordinator.hasPending("remove-2")).toBe(true),
    );
    expect(allowed.prepareInput).not.toHaveBeenCalled();
    allowed.coordinator.resolve("remove-2", "allow-once");
    await allowedRun;
    expect(allowed.prepareInput).toHaveBeenCalledOnce();
  });

  test.each([
    ["replaceFusionMember", moveLine],
    [
      "petrinaut_replace_fusion_member",
      { editor_id: hashProcessEditorId, ...moveLine },
    ],
  ])(
    "%s waits for approval, as taking the member out alone does",
    async (toolName, input) => {
      const { calls, coordinator } = issuedCalls(toolName, input);
      const execute = vi.fn(async () => ({ output: { applied: true } }));
      const run = calls.run(
        {
          toolCallId: "replace-1",
          toolName,
          input,
          signal: new AbortController().signal,
        },
        execute,
      );
      await vi.waitFor(() =>
        expect(coordinator.hasPending("replace-1")).toBe(true),
      );
      expect(execute).not.toHaveBeenCalled();
      coordinator.resolve("replace-1", "allow-once");

      await run;
      expect(execute).toHaveBeenCalledOnce();
    },
  );

  test("a constructive call runs without asking", async () => {
    const input = {
      id: "place",
      name: "Place",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const { calls, coordinator } = issuedCalls("addPlace", input);
    const request = vi.spyOn(coordinator, "request");
    const execute = vi.fn(async () => ({ output: { applied: true } }));

    await calls.run(
      {
        toolCallId: "add-1",
        toolName: "addPlace",
        input,
        signal: new AbortController().signal,
      },
      execute,
    );
    expect(request).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledOnce();
  });

  describe("an update of a port or a component instance", () => {
    const runUpdate = (toolName: string, input: unknown) => {
      const { calls, coordinator } = issuedCalls(
        toolName,
        input,
        undefined,
        netWith(wiredNet).get(),
      );
      const execute = vi.fn(async () => ({ output: { applied: true } }));
      const run = calls.run(
        {
          toolCallId: "update-1",
          toolName,
          input,
          signal: new AbortController().signal,
        },
        execute,
      );
      return { coordinator, execute, run };
    };
    const forHash = (input: object) => ({
      editor_id: hashProcessEditorId,
      ...input,
    });

    test.each([
      ["updatePlace", unmarkPort()],
      ["updateComponentInstance", repoint("m1")],
      ["petrinaut_update_place", forHash(unmarkPort())],
      ["petrinaut_update_component_instance", forHash(repoint("m1"))],
    ])(
      "%s waits for approval when it would take arcs or fusion memberships",
      async (toolName, input) => {
        const { coordinator, execute, run } = runUpdate(toolName, input);
        await vi.waitFor(() =>
          expect(coordinator.hasPending("update-1")).toBe(true),
        );
        expect(execute).not.toHaveBeenCalled();
        coordinator.resolve("update-1", "allow-once");

        await run;
        expect(execute).toHaveBeenCalledOnce();
      },
    );

    test.each([
      ["updatePlace", unmarkPort({ name: "Inlet" })],
      ["updateComponentInstance", repoint("m2")],
      ["petrinaut_update_place", forHash(unmarkPort({ name: "Inlet" }))],
      ["petrinaut_update_component_instance", forHash(repoint("m2"))],
    ])(
      "%s runs without asking when it takes nothing",
      async (toolName, input) => {
        const { coordinator, execute, run } = runUpdate(toolName, input);
        const request = vi.spyOn(coordinator, "request");

        await run;
        expect(request).not.toHaveBeenCalled();
        expect(execute).toHaveBeenCalledOnce();
      },
    );

    const clearChoice = { instanceId: "m1", update: { implementation: null } };
    const unmarkInterface = {
      componentId: "machine",
      update: { interface: false },
    };

    // Neither removes what the user built, as clearing the document's default
    // with `setImplementation` does not.
    test.each([
      ["updateComponentInstance", clearChoice],
      ["petrinaut_update_component_instance", forHash(clearChoice)],
      ["updateComponent", unmarkInterface],
      ["petrinaut_update_component", forHash(unmarkInterface)],
    ])(
      "%s runs without asking when it clears a choice or an interface flag",
      async (toolName, input) => {
        const { coordinator, execute, run } = runUpdate(toolName, input);
        const request = vi.spyOn(coordinator, "request");

        await run;
        expect(request).not.toHaveBeenCalled();
        expect(execute).toHaveBeenCalledOnce();
      },
    );
  });

  test("Stop before approval reports nothing and never runs", async () => {
    const input = { placeId: "queue" };
    const { calls, coordinator, posted } = issuedCalls("removePlace", input);
    const controller = new AbortController();
    const execute = vi.fn(async () => ({ output: { applied: true } }));
    const run = calls.run(
      {
        toolCallId: "remove-1",
        toolName: "removePlace",
        input,
        signal: controller.signal,
      },
      execute,
    );
    await vi.waitFor(() =>
      expect(coordinator.hasPending("remove-1")).toBe(true),
    );
    controller.abort();

    await run;
    expect(execute).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });
});
