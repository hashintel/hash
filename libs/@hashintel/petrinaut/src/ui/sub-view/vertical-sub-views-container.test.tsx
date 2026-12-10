/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defaultPetrinautNavigationState } from "../../react/navigation/navigation";
import { PetrinautNavigationProvider } from "../../react/navigation/navigation-provider";
import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../react/state/user-settings-context";
import { PetrinautPresentationProvider } from "../presentation/presentation-provider";
import { VerticalSubViewsContainer } from "./vertical-sub-views-container";

import type { PetrinautNavigationController } from "../../react/navigation/navigation";
import type { SubView } from "./types";
import type { ComponentProps } from "react";

vi.mock("@hashintel/ds-components", async (importOriginal) => {
  const components =
    await importOriginal<typeof import("@hashintel/ds-components")>();
  return {
    ...components,
    Button: (props: ComponentProps<typeof components.Button>) => (
      <components.Button
        {...props}
        tooltipOptions={{ ...props.tooltipOptions, disableTooltip: true }}
      />
    ),
  };
});

// The height a panel may take is what the container asks of the library, so
// a test reads it where it is handed over.
vi.mock("react-resizable-panels", async (importOriginal) => {
  const library =
    await importOriginal<typeof import("react-resizable-panels")>();
  return {
    ...library,
    Panel: (props: ComponentProps<typeof library.Panel>) => (
      <library.Panel {...props} data-max-size={String(props.maxSize)} />
    ),
  };
});

const updateSubViewSection = vi.fn();
const originalAnimate = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "animate",
);

afterEach(() => {
  cleanup();
  if (originalAnimate)
    Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const Properties = () => {
  const [name, setName] = useState("Transition");
  return (
    <input
      aria-label="Name"
      value={name}
      onChange={(event) => setName(event.target.value)}
    />
  );
};

const Code = () => {
  const [code, setCode] = useState("return true;");
  return (
    <>
      <select aria-label="Function type" defaultValue="predicate">
        <option value="predicate">Predicate</option>
        <option value="stochastic">Stochastic rate</option>
      </select>
      <textarea
        aria-label="Code"
        value={code}
        onChange={(event) => setCode(event.target.value)}
      />
    </>
  );
};

const subViews: SubView[] = [
  {
    id: "properties",
    title: "Transition Collision",
    main: true,
    component: Properties,
  },
  {
    id: "code",
    title: "Firing Time",
    component: Code,
    canMaximize: true,
    headerActionMutates: true,
    headerAction: () => <button type="button">Load template</button>,
  },
];

const Harness = ({
  views = subViews,
  itemId = "one",
  profile = "editor",
  showAnimations = true,
  navigation,
  codeCollapsed = false,
}: {
  views?: SubView[];
  itemId?: string;
  profile?: "editor" | "preview";
  showAnimations?: boolean;
  navigation?: PetrinautNavigationController;
  codeCollapsed?: boolean;
}) => (
  <UserSettingsContext
    value={{
      ...defaultUserSettingsContextValue,
      showAnimations,
      subViewPanels: {
        test: {
          properties: { collapsed: false, height: 240 },
          code: { collapsed: codeCollapsed, height: 180 },
        },
      },
      updateSubViewSection,
    }}
  >
    <PetrinautPresentationProvider profile={profile}>
      <PetrinautNavigationProvider key={itemId} controller={navigation}>
        <VerticalSubViewsContainer key={itemId} name="test" subViews={views} />
      </PetrinautNavigationProvider>
    </PetrinautPresentationProvider>
  </UserSettingsContext>
);

describe("maximizing a subview", () => {
  it("opens a collapsed code section directly without changing its saved collapse state", () => {
    render(<Harness codeCollapsed showAnimations={false} />);
    expect(screen.queryByRole("textbox", { name: "Code" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Load template" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    expect(screen.getByRole("textbox", { name: "Code" })).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    );
    expect(
      screen
        .getByRole("button", { name: "Firing Time" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(
      screen.getByRole("button", { name: "Expand Firing Time" }),
    ).toBeDefined();
    expect(screen.queryByRole("textbox", { name: "Code" })).toBeNull();
    expect(updateSubViewSection).not.toHaveBeenCalled();
  });

  it("follows routed Back and Forward without writing new history entries", () => {
    const state = defaultPetrinautNavigationState;
    const onNavigate = vi.fn<PetrinautNavigationController["onNavigate"]>();
    const view = render(<Harness navigation={{ state, onNavigate }} />);
    const code = screen.getByRole("textbox", { name: "Code" });
    fireEvent.change(code, { target: { value: "return false;" } });
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    expect(
      screen.queryByRole("navigation", { name: "Properties path" }),
    ).toBeNull();
    const request = onNavigate.mock.calls.at(-1)!;
    expect(request[1]).toEqual({
      history: "push",
      intent: { cause: "user", action: "subview" },
    });
    const expandedState = request[0](state);
    expect(expandedState.expandedSubView).toEqual({
      container: "test",
      id: "code",
    });
    view.rerender(
      <Harness navigation={{ state: expandedState, onNavigate }} />,
    );
    expect(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    ).toBeTruthy();
    view.rerender(<Harness navigation={{ state, onNavigate }} />);
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
    view.rerender(
      <Harness navigation={{ state: expandedState, onNavigate }} />,
    );
    expect(screen.getByRole("textbox", { name: "Code" })).toBe(code);
    expect((code as HTMLTextAreaElement).value).toBe("return false;");
    expect(onNavigate).toHaveBeenCalledOnce();
    fireEvent.click(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    );
    expect(
      onNavigate.mock.calls.at(-1)?.[0](expandedState).expandedSubView,
    ).toBeNull();
  });

  it("opens a collapsed section from a link without changing saved section sizes", () => {
    const onNavigate = vi.fn<PetrinautNavigationController["onNavigate"]>();
    render(
      <Harness
        codeCollapsed
        navigation={{
          state: {
            ...defaultPetrinautNavigationState,
            expandedSubView: { container: "test", id: "code" },
          },
          onNavigate,
        }}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Code" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    ).toBeTruthy();
    expect(updateSubViewSection).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("replaces an unavailable routed section instead of adding history", () => {
    const onNavigate = vi.fn<PetrinautNavigationController["onNavigate"]>();
    render(
      <Harness
        navigation={{
          state: {
            ...defaultPetrinautNavigationState,
            expandedSubView: { container: "test", id: "missing" },
          },
          onNavigate,
        }}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
    expect(onNavigate.mock.calls[0]?.[1]).toEqual({
      history: "replace",
      intent: { cause: "normalization", action: "subview" },
    });
  });

  it("uses the main SubView title as the live breadcrumb parent", () => {
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    expect(
      screen.getByRole("navigation", { name: "Properties path" }).textContent,
    ).toBe("Transition CollisionFiring Time");
    view.rerender(
      <Harness
        views={subViews.map((subView) =>
          subView.main
            ? { ...subView, title: "Transition Renamed collision" }
            : subView,
        )}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Back to Transition Renamed collision",
      }),
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  });
  it("keeps both sections mounted and restores their inputs without saving new sizes", async () => {
    render(<Harness />);
    const name = screen.getByRole("textbox", { name: "Name" });
    const code = screen.getByRole("textbox", { name: "Code" });
    fireEvent.change(name, { target: { value: "Collision" } });
    fireEvent.change(code, { target: { value: "return false;" } });
    const expand = screen.getByRole("button", { name: "Expand Firing Time" });
    expand.focus();
    fireEvent.click(expand);

    const back = screen.getByRole("button", {
      name: "Back to Transition Collision",
    });
    await waitFor(() => expect(document.activeElement).toBe(back));
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(name.isConnected).toBe(true);
    expect(screen.getByRole("textbox", { name: "Code" })).toBe(code);
    expect(
      screen.getByRole("combobox", { name: "Function type" }),
    ).toBeTruthy();
    fireEvent.click(back);

    expect(screen.getByRole("textbox", { name: "Name" })).toBe(name);
    expect(name.getAttribute("value")).toBe("Collision");
    expect((code as HTMLTextAreaElement).value).toBe("return false;");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Expand Firing Time" }),
      ),
    );
    expect(updateSubViewSection).not.toHaveBeenCalled();
  });

  it("leaves focus in the section's content when it is there as the section fills the container", async () => {
    render(<Harness />);
    const code = screen.getByRole("textbox", { name: "Code" });
    code.focus();
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));

    expect(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    ).toBeTruthy();
    // Two frames: the header takes focus, when it does, in the first.
    await act(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    expect(document.activeElement).toBe(code);
  });

  it("returns with Escape and clears maximization when changing items or removing a section", async () => {
    const view = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    const parent = screen.getByRole("button", {
      name: "Back to Transition Collision",
    });
    await waitFor(() => expect(document.activeElement).toBe(parent));
    fireEvent.keyDown(parent, {
      key: "Escape",
    });
    expect(
      screen.queryByRole("button", { name: "Back to Transition Collision" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    view.rerender(<Harness itemId="two" />);
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Back to Transition Collision" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    view.rerender(
      <Harness
        itemId="two"
        views={subViews.filter((subView) => subView.id !== "code")}
      />,
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  });

  it("keeps expansion available when the presentation hides mutation actions", () => {
    render(<Harness profile="preview" />);
    expect(screen.queryByRole("button", { name: "Load template" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    expect(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    ).toBeTruthy();
  });
});

const mockAnimations = () => {
  const animations: {
    element: HTMLElement;
    frames: Keyframe[];
    options: KeyframeAnimationOptions;
    finish: () => void;
    cancel: ReturnType<typeof vi.fn>;
  }[] = [];
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: function animate(
      this: HTMLElement,
      frames: Keyframe[],
      options: KeyframeAnimationOptions,
    ) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const cancel = vi.fn();
      animations.push({
        element: this,
        frames,
        options,
        finish: resolve,
        cancel,
      });
      return { finished: promise, cancel };
    },
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function getBoundingClientRect(this: HTMLElement) {
      return this.hasAttribute("data-group") ||
        this.hasAttribute("data-expanded-subview")
        ? new DOMRect(0, 0, 450, 656)
        : new DOMRect(0, 200, 450, 250);
    },
  );
  return animations;
};

it.each([
  { showAnimations: true, reducedMotion: false },
  { showAnimations: false, reducedMotion: false },
  { showAnimations: true, reducedMotion: true },
])(
  "returns focus to the expand action after closing a collapsed deep link (%j)",
  async ({ showAnimations, reducedMotion }) => {
    const animations = mockAnimations();
    vi.stubGlobal("matchMedia", () => ({
      matches: reducedMotion,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const state = {
      ...defaultPetrinautNavigationState,
      expandedSubView: { container: "test", id: "code" },
    };
    const onNavigate = vi.fn<PetrinautNavigationController["onNavigate"]>();
    const view = render(
      <Harness
        codeCollapsed
        showAnimations={showAnimations}
        navigation={{ state, onNavigate }}
      />,
    );
    const back = screen.getByRole("button", {
      name: "Back to Transition Collision",
    });
    await waitFor(() => expect(document.activeElement).toBe(back));
    fireEvent.click(back);
    const returnRequest = onNavigate.mock.calls.at(-1);
    expect(returnRequest).toBeDefined();
    const restoredState = returnRequest![0](state);
    expect(restoredState.expandedSubView).toBeNull();
    view.rerender(
      <Harness
        codeCollapsed
        showAnimations={showAnimations}
        navigation={{ state: restoredState, onNavigate }}
      />,
    );

    if (showAnimations && !reducedMotion) {
      const restoration = animations.find((animation) =>
        animation.element.hasAttribute("data-subview-section"),
      );
      expect(restoration).toBeDefined();
      expect(document.activeElement).toBe(back);
      await act(async () => restoration?.finish());
    } else {
      expect(animations).toHaveLength(0);
    }

    const header = screen.getByRole("button", {
      name: "Firing Time",
    });
    expect(header.getAttribute("aria-expanded")).toBe("false");
    const expand = screen.getByRole("button", { name: "Expand Firing Time" });
    expect(screen.queryByRole("textbox", { name: "Code" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(expand));
    expect(updateSubViewSection).not.toHaveBeenCalled();
  },
);

it("animates how the section is drawn in both directions and can reverse an unfinished expansion", async () => {
  const animations = mockAnimations();
  render(<Harness />);
  const code = screen.getByRole("textbox", { name: "Code" });
  fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
  const expansion = animations.find((animation) =>
    animation.element.hasAttribute("data-subview-section"),
  );
  // The section is laid out at the container's 656 px from the first frame,
  // moved to where it was and clipped to the 250 px it had.
  const stacked = {
    transform: "translateY(200px)",
    clipPath: "inset(0px 0px 406px 0px)",
  };
  const maximized = {
    transform: "translateY(0px)",
    clipPath: "inset(0px 0px 0px 0px)",
  };
  expect(expansion?.frames).toEqual([stacked, maximized]);
  expect(expansion?.options.fill).toBe("none");
  fireEvent.click(
    screen.getByRole("button", { name: "Back to Transition Collision" }),
  );
  expect(expansion?.cancel).toHaveBeenCalledOnce();
  const restoration = animations
    .filter((animation) =>
      animation.element.hasAttribute("data-subview-section"),
    )
    .at(-1);
  expect(restoration?.frames).toEqual([maximized, stacked]);
  expect(restoration?.options.fill).toBe("forwards");
  const expandedAtCleanup: boolean[] = [];
  restoration?.cancel.mockImplementation(() => {
    expandedAtCleanup.push(
      restoration.element.hasAttribute("data-expanded-subview"),
    );
  });
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  await act(async () => restoration?.finish());
  expect(expandedAtCleanup).toEqual([false]);
  expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Code" })).toBe(code);
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Expand Firing Time" }),
    ),
  );
  expect(updateSubViewSection).not.toHaveBeenCalled();
});

it.each([
  { showAnimations: false, reducedMotion: false },
  { showAnimations: true, reducedMotion: true },
])(
  "restores immediately when motion is disabled (%j)",
  ({ showAnimations, reducedMotion }) => {
    const animations = mockAnimations();
    vi.stubGlobal("matchMedia", () => ({
      matches: reducedMotion,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    render(<Harness showAnimations={showAnimations} />);
    fireEvent.click(screen.getByRole("button", { name: "Expand Firing Time" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Back to Transition Collision" }),
    );
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
    expect(animations).toHaveLength(0);
  },
);

it("retains visited code while collapsed and releases it when selecting another item", () => {
  const views = subViews.map((subView) => ({
    ...subView,
    retainOnCollapse: true,
  }));
  const view = render(<Harness views={views} codeCollapsed />);
  expect(
    screen.queryByRole("textbox", { name: "Code", hidden: true }),
  ).toBeNull();
  view.rerender(<Harness views={views} />);
  const editor = screen.getByRole("textbox", { name: "Code" });
  fireEvent.change(editor, { target: { value: "return false;" } });
  view.rerender(<Harness views={views} codeCollapsed />);
  expect(screen.queryByRole("textbox", { name: "Code" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Code", hidden: true })).toBe(
    editor,
  );
  view.rerender(<Harness views={views} />);
  expect(screen.getByRole("textbox", { name: "Code" })).toBe(editor);
  expect((editor as HTMLTextAreaElement).value).toBe("return false;");
  view.rerender(<Harness views={views} itemId="two" codeCollapsed />);
  expect(
    screen.queryByRole("textbox", { name: "Code", hidden: true }),
  ).toBeNull();
});

it("shows the resize cursor itself, on the strip a pointer grabs the separator between two sections by", () => {
  render(<Harness />);

  const separator = screen.getByRole("separator");
  expect(separator.className).toContain("cursor_ns-resize");
  expect(separator.className).toContain("before:h_[var(--grab-size)]");
});

it("keeps a section's panel at its collapsed height when it is expanded on its way to filling the container, until it covers the others", async () => {
  const animations = mockAnimations();
  const onNavigate = () => {};
  const view = render(
    <Harness
      codeCollapsed
      navigation={{ state: defaultPetrinautNavigationState, onNavigate }}
    />,
  );
  const collapsedMaxSize = () =>
    view.container.querySelector("#code")?.getAttribute("data-max-size");
  const collapsed = collapsedMaxSize();
  expect(collapsed).not.toBe("undefined");

  // What a link to the section's code does: fill the container with it, then
  // expand it.
  const filled = {
    ...defaultPetrinautNavigationState,
    expandedSubView: { container: "test", id: "code" },
  };
  view.rerender(
    <Harness codeCollapsed navigation={{ state: filled, onNavigate }} />,
  );
  expect(animations.length).toBeGreaterThan(0);
  view.rerender(
    <Harness
      codeCollapsed={false}
      navigation={{ state: filled, onNavigate }}
    />,
  );
  expect(collapsedMaxSize()).toBe(collapsed);

  await act(async () => {
    for (const animation of animations) {
      animation.finish();
    }
  });
  expect(collapsedMaxSize()).toBe("undefined");
});
