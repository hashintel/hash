/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getDocumentUri } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../react/document/active-net-context";
import { CodeNavigationContext } from "../../../../monaco/code-navigation-context";
import { definePetrinautPlugin } from "../../../../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../../../../plugins/plugins-test-harness";
import { CodeTemplateMenu } from "./code-template-menu";

import type { PetrinautPlugin } from "../../../../plugins/define-petrinaut-plugin";
import type { ReactNode } from "react";

afterEach(cleanup);

const path = getDocumentUri("transition-lambda", "infect");

const writingPlugin = definePetrinautPlugin(
  { id: "test.writing", name: "Writing", assistant: true },
  {
    assistant: {
      content: <p>Plugin chat</p>,
      edit: () => Promise.resolve({ kind: "declined" as const, note: "" }),
    },
  },
);

const chatOnlyPlugin = definePetrinautPlugin(
  { id: "test.chat-only", name: "Chat only", assistant: true },
  { assistant: { content: <p>Plugin chat</p> } },
);

const open = vi.fn(() => true);

const Navigation = ({ children }: { children: ReactNode }) => (
  <CodeNavigationContext
    value={{
      enabled: true,
      entries: [],
      open,
      focusRequest: null,
      acknowledgeFocus: () => {},
      promptPath: null,
      closePrompt: () => {},
    }}
  >
    {children}
  </CodeNavigationContext>
);

const openMenu = (
  plugins: readonly PetrinautPlugin[],
  { readonly = false, Around = Navigation } = {},
) => {
  renderPlugins(
    plugins,
    <Around>
      <CodeTemplateMenu path={path} onLoadDefault={() => {}} />
    </Around>,
    { readonly },
  );
  fireEvent.click(screen.getByRole("button", { name: "More options" }));
  return screen.findByRole("menuitem", { name: "Load default template" });
};

describe("CodeTemplateMenu", () => {
  it("opens the request line of its code where the assistant can write", async () => {
    await openMenu([writingPlugin]);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Write with the assistant" }),
    );
    await waitFor(() =>
      expect(open).toHaveBeenCalledExactlyOnceWith(path, { prompt: true }),
    );
  });

  it("offers no request where the assistant cannot write, or none runs", async () => {
    await openMenu([chatOnlyPlugin]);
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    cleanup();

    await openMenu([]);
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });

  it("offers no request for a document that cannot be edited, or for the code of a component", async () => {
    await openMenu([writingPlugin], { readonly: true });
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
    cleanup();

    const InComponent = ({ children }: { children: ReactNode }) => (
      <ActiveNetContext
        value={{
          activeNet: {
            places: [],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
            componentInstances: [],
            fusions: [],
          },
          activeComponentId: "stage",
          setActiveComponentId: () => {},
        }}
      >
        <Navigation>{children}</Navigation>
      </ActiveNetContext>
    );
    await openMenu([writingPlugin], { Around: InComponent });
    expect(screen.getAllByRole("menuitem")).toHaveLength(1);
  });
});
