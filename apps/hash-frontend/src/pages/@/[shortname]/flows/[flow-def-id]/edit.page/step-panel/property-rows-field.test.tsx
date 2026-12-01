// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { actionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { createFlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";

import { PropertyRowsField } from "./property-rows-field";
import { toPropertyPatches } from "./property-rows-field/property-form";

import type { PropertyRow } from "./property-rows-field/property-form";
import type { SettableProperty } from "./property-rows-field/settable-properties";
import type { BaseUrl, VersionedUrl } from "@blockprotocol/type-system";
import type { ReactNode } from "react";

const fixtures = vi.hoisted(() => {
  const root = "https://example.com/@acme/types";
  return {
    active: `${root}/entity-type/active/` as BaseUrl,
    archived: `${root}/entity-type/archived/` as BaseUrl,
    first: `${root}/property-type/first/` as BaseUrl,
    second: `${root}/property-type/second/` as BaseUrl,
    text: `${root}/data-type/text/v/1` as VersionedUrl,
    number: `${root}/data-type/number/v/1` as VersionedUrl,
    sourceTypes: [] as BaseUrl[],
  };
});

vi.mock(
  "../../../../../../../shared/entity-types-context/hooks/use-entity-types-context-required",
  () => ({
    useEntityTypesContextRequired: () => ({
      entityTypes: [fixtures.active, fixtures.archived].map((baseUrl) => ({
        schema: { $id: `${baseUrl}v/1` },
        metadata: {
          recordId: { baseUrl, version: 1 },
          temporalVersioning: {
            transactionTime: {
              end: {
                kind: baseUrl === fixtures.archived ? "exclusive" : "unbounded",
              },
            },
          },
        },
      })),
    }),
  }),
);
vi.mock("../shared/item-name", () => ({
  getSourceEntityTypes: () => fixtures.sourceTypes,
}));
vi.mock("../shared/value-display", () => ({ getKindIcon: () => "text" }));
vi.mock("./input-field", () => ({ InputField: () => null }));
vi.mock("./shared/use-condition-ontology", () => ({
  useConditionOntology: () => ({}),
}));
vi.mock("./property-rows-field/settable-properties", () => {
  const first: SettableProperty = {
    title: "First",
    baseUrl: fixtures.first,
    dataTypeId: fixtures.text,
    valueKind: { kind: "Text" },
  };
  const second: SettableProperty = {
    title: "Second",
    baseUrl: fixtures.second,
    dataTypeId: fixtures.text,
    valueKind: { kind: "Text" },
  };
  return {
    getLatestSettableProperties: (_ontology: unknown, types: VersionedUrl[]) =>
      types.flatMap((id) =>
        id === `${fixtures.archived}v/1` ? [second] : [first, second],
      ),
    getSettableProperties: () => [
      { ...first, dataTypeId: fixtures.number, valueKind: { kind: "Number" } },
      second,
    ],
  };
});
vi.mock("./shared/condition-rows", () => ({
  AddFilterMenu: ({
    options,
    onPick,
  }: {
    options: SettableProperty[];
    onPick: (property: SettableProperty) => void;
  }) =>
    options.map((option) => (
      <button key={option.baseUrl} type="button" onClick={() => onPick(option)}>
        Add {option.title}
      </button>
    )),
  UnreadableCondition: () => <div>Properties are read-only</div>,
}));
vi.mock("@hashintel/ds-components", () => ({
  Button: () => null,
  Form: {
    Field: ({
      children,
      errors,
    }: {
      children: ReactNode;
      errors?: string[];
    }) => (
      <div>
        {children}
        {errors?.map((error) => (
          <p key={error}>{error}</p>
        ))}
      </div>
    ),
  },
  LoadingSpinner: () => null,
  Select: ({
    items,
    value,
    onChange,
    "aria-label": label,
  }: {
    items: { value: string; text: string }[];
    value: string;
    onChange: (value: string) => void;
    "aria-label": string;
  }) => (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {items.map((item) => (
        <option key={item.value} value={item.value}>
          {item.text}
        </option>
      ))}
    </select>
  ),
  NumberInput: () => null,
  TextInput: ({
    value,
    onChange,
    "aria-label": label,
  }: {
    value: string;
    onChange?: (text: string) => void;
    "aria-label": string;
  }) => (
    <input
      aria-label={label}
      value={value}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

const { updateEntity } = actionDefinitions;
const patchInput = updateEntity.inputs.find(
  ({ name }) => name === "propertyPatches",
)!;
const stepId = "update";

const renderField = (rows: PropertyRow[]) => {
  const editor = createFlowEditor({
    name: "Test flow",
    description: "",
    inputs: [],
    outputs: [],
    steps: [
      {
        kind: "action",
        actionDefinitionId: "updateEntity",
        description: "",
        stepId,
        inputs: {
          propertyPatches: {
            kind: "constant",
            payload: { kind: "PropertyPatch", value: toPropertyPatches(rows) },
          },
        },
      },
    ],
  });
  const getPatches = () => {
    const [step] = editor.getState().flowDefinition.steps;
    return step?.kind === "action" ? step.inputs.propertyPatches : undefined;
  };
  const Field = () => {
    const { flowDefinition } = useSyncExternalStore(
      editor.subscribe,
      editor.getState,
    );
    return (
      <PropertyRowsField
        actionDefinition={updateEntity}
        editor={editor}
        flowDefinition={flowDefinition}
        input={patchInput}
        source={getPatches()}
        stepId={stepId}
        problems={[]}
        onSelectStart={() => {}}
      />
    );
  };
  render(<Field />);
  return { editor, getPatches };
};

afterEach(() => {
  cleanup();
  fixtures.sourceTypes = [];
});

describe("PropertyRowsField", () => {
  it("preserves an incompatible value and lets the other rows be edited when the type changes", () => {
    const first = {
      propertyBaseUrl: fixtures.first,
      op: "set",
      dataTypeId: fixtures.text,
      value: "Before",
    } as const;
    const second = {
      ...first,
      propertyBaseUrl: fixtures.second,
      value: "Still valid",
    };
    const { editor, getPatches } = renderField([first, second]);

    fireEvent.change(screen.getByLabelText("First"), { target: { value: "" } });
    expect(screen.getByText("Enter a value")).toBeTruthy();

    act(() => {
      editor.setInputSource(stepId, "entityTypeIds", {
        kind: "constant",
        payload: {
          kind: "VersionedUrl",
          value: [`${fixtures.active}v/1` as VersionedUrl],
        },
      });
    });

    expect(
      screen.getByText("Enter a new value for this property"),
    ).toBeTruthy();
    expect(screen.getByText("Before")).toBeTruthy();
    expect(screen.queryByText("Enter a value")).toBeNull();
    fireEvent.change(screen.getByLabelText("Second"), {
      target: { value: "Edited" },
    });
    expect(getPatches()).toEqual({
      kind: "constant",
      payload: {
        kind: "PropertyPatch",
        value: toPropertyPatches([first, { ...second, value: "Edited" }]),
      },
    });
  });

  it("keeps an unfinished add when a saved removal is switched to Set to", () => {
    const { getPatches } = renderField([
      { propertyBaseUrl: fixtures.first, op: "remove" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Add Second" }));
    fireEvent.change(screen.getByLabelText("What to do with First"), {
      target: { value: "set" },
    });

    expect(screen.getByLabelText("First")).toBeTruthy();
    expect(screen.getByLabelText("Second")).toBeTruthy();
    expect(getPatches()).toEqual({
      kind: "constant",
      payload: { kind: "PropertyPatch", value: [] },
    });

    fireEvent.change(screen.getByLabelText("Second"), {
      target: { value: "Original draft" },
    });
    expect(screen.getByLabelText("First")).toBeTruthy();
    expect(getPatches()).toEqual({
      kind: "constant",
      payload: {
        kind: "PropertyPatch",
        value: toPropertyPatches([
          {
            propertyBaseUrl: fixtures.second,
            op: "set",
            dataTypeId: fixtures.text,
            value: "Original draft",
          },
        ]),
      },
    });
  });

  it("offers properties for an upstream query scoped to an archived type", () => {
    fixtures.sourceTypes = [fixtures.archived];
    renderField([]);
    expect(screen.getByRole("button", { name: "Add Second" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add First" })).toBeNull();
  });
});
