/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { use, type ReactNode } from "react";
import { describe, expect, test } from "vitest";

import { toPetrinautId, type SDCPN } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { createWrapper, emptySdcpn } from "./editor-test-harness";
import { useEntityNames } from "./use-entity-names";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const transition = (id: string, name: string) => ({
  id,
  name,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate" as const,
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const sdcpn: SDCPN = {
  ...emptySdcpn,
  places: [place("place-queue", "Queue"), place("place-1", "Place1")],
  transitions: [transition("transition-serve", "Serve")],
  types: [
    {
      id: "type-ticket",
      name: "Ticket",
      iconSlug: "circle",
      displayColor: "#3b82f6",
      elements: [
        { id: "element-age", name: "age", type: "real" },
        { id: "element-size", name: "size", type: "real" },
      ],
    },
  ],
  components: [
    {
      id: "component-stage",
      name: "Stage",
      places: [place("stage-in", "In")],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
  ],
};

const ActiveNet = ({
  activeComponentId,
  children,
}: {
  activeComponentId: string | null;
  children: ReactNode;
}) => (
  <ActiveNetContext value={{ ...use(ActiveNetContext), activeComponentId }}>
    {children}
  </ActiveNetContext>
);

/**
 * The hook over `sdcpn`, with the net of `activeComponentId` open. The
 * document holds each id in its canonical form, as the editor reads it.
 */
const renderNames = (openComponentId: string | null = null) => {
  const { Wrapper, instance } = createWrapper({ sdcpn });
  const activeComponentId =
    openComponentId === null ? null : toPetrinautId(openComponentId);
  const InNet = ({ children }: { children: ReactNode }) => (
    <Wrapper>
      <ActiveNet activeComponentId={activeComponentId}>{children}</ActiveNet>
    </Wrapper>
  );
  const { result } = renderHook(useEntityNames, { wrapper: InNet });
  return { names: () => result.current, instance };
};

describe("useEntityNames", () => {
  test("refuses a name an entity of another kind has in the open net", () => {
    const { names } = renderNames();

    expect(names().validate({ kind: "place" }, "Serve")).toEqual({
      valid: false,
      error:
        "A transition of the net is already named `Serve`. Every name is unique there.",
    });
    expect(names().accepts({ kind: "place" }, "Serve")).toBe(false);
  });

  test("lets the entity being renamed keep its own name", () => {
    const { names } = renderNames();

    expect(
      names().validate(
        { kind: "place" },
        "Queue",
        toPetrinautId("place-queue"),
      ),
    ).toEqual({ valid: true, name: "Queue" });
  });

  test("refuses a name that is not written as its kind is", () => {
    const { names } = renderNames();

    expect(names().validate({ kind: "place" }, "waiting room").valid).toBe(
      false,
    );
    // A name with a space around it is one the field can trim, and no name
    // as it is written.
    expect(names().validate({ kind: "place" }, " Lobby ")).toEqual({
      valid: true,
      name: "Lobby",
    });
    expect(names().accepts({ kind: "place" }, " Lobby ")).toBe(false);
  });

  test("names an entity among those of the open net only", () => {
    const { names } = renderNames("component-stage");

    // `Queue` is a place of the root net, `In` a place of the component.
    expect(names().accepts({ kind: "place" }, "Queue")).toBe(true);
    expect(names().accepts({ kind: "place" }, "In")).toBe(false);
  });

  test("names a token attribute among those of its token type", () => {
    const { names } = renderNames();
    const site = {
      kind: "typeElement",
      typeId: toPetrinautId("type-ticket"),
    } as const;
    const age = toPetrinautId("element-age");

    expect(names().accepts(site, "size", age)).toBe(false);
    expect(names().accepts(site, "age", age)).toBe(true);
    // A place of the net is no attribute of the token type.
    expect(names().accepts(site, "queue", age)).toBe(true);
  });

  test("names a component among the components of the document", () => {
    const { names } = renderNames();

    expect(names().accepts({ kind: "component" }, "Stage")).toBe(false);
    expect(names().accepts({ kind: "component" }, "Queue")).toBe(true);
    expect(names().next({ kind: "component" })).toBe("Component1");
  });

  test("proposes the first name nothing has in the open net", () => {
    const { names } = renderNames();

    expect(names().next({ kind: "place" })).toBe("Place2");
    expect(names().next({ kind: "transition" })).toBe("Transition1");
    expect(names().next({ kind: "parameter" })).toBe("parameter_1");
  });

  test("gives any text the form of a name nothing has", () => {
    const { names } = renderNames();

    expect(names().unique({ kind: "componentInstance" }, "Hospital Ward")).toBe(
      "HospitalWard",
    );
    expect(names().unique({ kind: "componentInstance" }, "Queue")).toBe(
      "Queue2",
    );
  });

  test("reads the document as it is when asked, not as it was rendered", () => {
    const { names, instance } = renderNames();
    const held = names();

    act(() => {
      instance.mutations.addPlace(place("place-2", "Place2"));
    });

    expect(held.next({ kind: "place" })).toBe("Place3");
    expect(held.accepts({ kind: "transition" }, "Place2")).toBe(false);
  });
});
