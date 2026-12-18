// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";
import { compileFlowDefinition } from "@local/flow-petri-net/compile-flow-definition";

import { FlowNetView } from "./flow-net-view";

import type { EntityId } from "@blockprotocol/type-system";
import type { SDCPN } from "@hashintel/petrinaut";
import type { PetrinautPreviewProps } from "@hashintel/petrinaut/preview";
import type { FlowDefinition } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("@local/flow-petri-net/compile-flow-definition", () => ({
  compileFlowDefinition: vi.fn(),
}));
vi.mock("../../../../shared/use-flow-run-events", () => ({
  useFlowRunEvents: vi.fn(),
}));
// Exercise the host's navigation contract without loading the canvas renderer.
vi.mock("next/dynamic", () => ({
  default:
    () =>
    ({ navigation }: PetrinautPreviewProps) => (
      <button
        type="button"
        onClick={() =>
          navigation?.onNavigate(
            (state) => ({
              ...state,
              selection: [{ type: "place", id: "queued" }],
            }),
            {
              history: "replace",
              intent: { cause: "user", action: "selection" },
            },
          )
        }
      >
        Select place
      </button>
    ),
}));

afterEach(cleanup);

it("keeps Root open after the selected subnet is removed and later restored", async () => {
  const net: SDCPN = {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
  };
  const withSubnet: SDCPN = {
    ...net,
    components: [{ ...net, id: "send-email", name: "Send email" }],
  };
  vi.mocked(compileFlowDefinition)
    .mockResolvedValueOnce(withSubnet)
    .mockResolvedValueOnce(withSubnet)
    .mockResolvedValueOnce(net)
    .mockResolvedValueOnce(withSubnet);

  const definition: FlowDefinition = {
    name: "Outreach",
    description: "",
    inputs: [],
    outputs: [],
    steps: [],
  };
  const view = (flowDefinition: FlowDefinition) => (
    <ThemeProvider theme={theme}>
      <FlowNetView
        flowDefinition={flowDefinition}
        flowDefinitionEntityId={"web~flow" as EntityId}
        renderControls={({ nets, openComponentId, onOpen }) => (
          <>
            <output>{openComponentId ?? "Root"}</output>
            {nets.map(({ componentId, name }) => (
              <button
                type="button"
                key={componentId ?? "root"}
                onClick={() => onOpen(componentId)}
              >
                {name}
              </button>
            ))}
          </>
        )}
      />
    </ThemeProvider>
  );
  const { rerender } = render(view(definition));
  fireEvent.click(await screen.findByRole("button", { name: "Send email" }));
  expect(screen.getByRole("status").textContent).toBe("send-email");

  rerender(view({ ...definition }));
  await screen.findByRole("button", { name: "Send email" });
  expect(screen.getByRole("status").textContent).toBe("send-email");

  rerender(view({ ...definition }));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Send email" })).toBeNull();
    expect(screen.getByRole("button", { name: "Select place" })).toBeTruthy();
  });
  fireEvent.click(screen.getByRole("button", { name: "Select place" }));
  expect(screen.getByRole("status").textContent).toBe("Root");

  rerender(view({ ...definition }));
  await screen.findByRole("button", { name: "Send email" });
  expect(screen.getByRole("status").textContent).toBe("Root");
});
