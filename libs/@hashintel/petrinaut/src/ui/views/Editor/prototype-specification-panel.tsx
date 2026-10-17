/**
 * PROTOTYPE — the panel a constraint or policy lever opens in from the edit
 * view's Specification list. The net format carries neither object yet, so
 * the panel shows the fixed prototype rows' fields in the shape the real
 * form would take and saves nothing: edits live in the panel and are gone
 * when it closes. A banner says so.
 */
import { createContext, use, useMemo, useState } from "react";

import {
  Button,
  Chip,
  Form,
  Select,
  type SelectItem,
  TextArea,
  TextInput,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { EditorContext } from "../../../react/state/editor-context";
import { SDCPNContext } from "../../../react/state/sdcpn-context";
import { Section, SectionList } from "../../components/section";
import { PROTOTYPE_CONSTRAINTS } from "../../constants/prototype-constraints";
import {
  PROTOTYPE_LEVER_KIND_LABELS,
  PROTOTYPE_LEVERS,
  type PrototypeLeverKind,
} from "../../constants/prototype-levers";
import { CodeEditor } from "../../monaco/code-editor";
import {
  SimulationPanel,
  SimulationPanelPresence,
} from "./panels/SimulateView/shared/simulation-panel";

import type { ReactNode } from "react";

/** Which prototype row is open; `id` null = a new one from the Add button. */
export type PrototypeSpecificationTarget = {
  kind: "constraint" | "lever";
  id: string | null;
};

export const PrototypeSpecificationContext = createContext<{
  target: PrototypeSpecificationTarget | null;
  open: (target: PrototypeSpecificationTarget) => void;
  close: () => void;
}>({ target: null, open: () => {}, close: () => {} });

export const PrototypeSpecificationProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const [target, setTarget] = useState<PrototypeSpecificationTarget | null>(
    null,
  );
  const value = useMemo(
    () => ({ target, open: setTarget, close: () => setTarget(null) }),
    [target],
  );
  return (
    <PrototypeSpecificationContext value={value}>
      {children}
    </PrototypeSpecificationContext>
  );
};

const bannerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  paddingX: "4",
  paddingY: "2",
  fontSize: "xs",
  color: "neutral.s90",
  background: "orange.a10",
  borderBottom: "1px solid",
  borderColor: "orange.a30",
});

const bodyStyle = css({
  display: "flex",
  flexDirection: "column",
  minHeight: "[0]",
  flex: "1",
  overflowY: "auto",
});

const hintStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
  lineHeight: "[1.4]",
});

const PrototypeBanner = ({ children }: { children: ReactNode }) => (
  <div className={bannerStyle} role="note">
    <Chip size="xs" color="orange" variant="soft">
      Prototype
    </Chip>
    <span>{children}</span>
  </div>
);

// -- Constraint ---------------------------------------------------------------

type ConstraintKind = "always" | "eventually" | "response" | "at-end";

const CONSTRAINT_KIND_ITEMS: SelectItem<ConstraintKind>[] = [
  { value: "always", text: "Always holds" },
  { value: "eventually", text: "Eventually holds" },
  { value: "response", text: "Response within a time bound" },
  { value: "at-end", text: "Holds at the end of the run" },
];

const kindFromFormula = (formula: string): ConstraintKind =>
  formula.includes("→ F")
    ? "response"
    : formula.startsWith("F[T]")
      ? "at-end"
      : formula.startsWith("F")
        ? "eventually"
        : "always";

const ConstraintForm = ({ id }: { id: string | null }) => {
  const source = PROTOTYPE_CONSTRAINTS.find((item) => item.id === id);
  const [name, setName] = useState(source?.name ?? "");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<ConstraintKind>(
    source ? kindFromFormula(source.formula) : "always",
  );
  const [formula, setFormula] = useState(source?.formula ?? "");
  const [code, setCode] = useState(source?.code ?? "");
  const [threshold, setThreshold] = useState("95");

  return (
    <SectionList>
      <Section title="General" collapsible defaultOpen>
        <Form.Field label="Constraint name" size="sm">
          <TextInput
            size="sm"
            value={name}
            onChange={setName}
          />
        </Form.Field>
        <Form.Field label="Description" size="sm">
          <TextArea
            className={css({ minHeight: "[80px]" })}
            size="sm"
            value={description}
            onChange={setDescription}
            placeholder="Why this must hold and what happens when it does not."
          />
        </Form.Field>
      </Section>
      <Section
        title="Condition"
        tooltip="The temporal reading is how the constraint is stated; the state expression is what the simulation checks at each step."
        collapsible
        defaultOpen
      >
        <Form.Field label="Temporal form" size="sm">
          <Select
            required
            aria-label="Temporal form"
            size="sm"
            value={kind}
            items={CONSTRAINT_KIND_ITEMS}
            onChange={setKind}
          />
        </Form.Field>
        <Form.Field label="Temporal reading" size="sm">
          <TextInput
            size="sm"
            value={formula}
            onChange={setFormula}
            placeholder="G (Backorders < 20)"
            className={css({ fontFamily: "mono" })}
          />
        </Form.Field>
        <Form.Field label="State expression" size="sm">
          <CodeEditor
            language="typescript"
            value={code}
            onChange={(value) => setCode(value ?? "")}
            height="30px"
            autoHeight
            path={`prototype-constraint-${id ?? "new"}.ts`}
          />
        </Form.Field>
        <p className={hintStyle}>
          Reads <code>state.places.&lt;Place&gt;.count</code> and{" "}
          <code>parameters.&lt;name&gt;</code>; the same surface as an
          experiment&apos;s state constraint.
        </p>
      </Section>
      <Section
        title="Pass threshold"
        tooltip="The share of an experiment's runs that must satisfy the constraint for a trial to pass."
        collapsible
        defaultOpen
      >
        <Form.Field label="Runs that must pass (%)" size="sm">
          <TextInput
            size="sm"
            value={threshold}
            onChange={setThreshold}
            inputMode="numeric"
          />
        </Form.Field>
      </Section>
    </SectionList>
  );
};

// -- Policy lever ---------------------------------------------------------------

const LEVER_KIND_ITEMS: SelectItem<PrototypeLeverKind>[] = (
  Object.keys(PROTOTYPE_LEVER_KIND_LABELS) as PrototypeLeverKind[]
).map((value) => ({ value, text: PROTOTYPE_LEVER_KIND_LABELS[value] }));

const LeverForm = ({ id }: { id: string | null }) => {
  const source = PROTOTYPE_LEVERS.find((item) => item.id === id);
  const { petriNetDefinition } = use(SDCPNContext);
  const transitionItems: SelectItem<string>[] =
    petriNetDefinition.transitions.map((transition) => ({
      value: transition.name,
      text: transition.name,
    }));
  // The prototype rows name transitions of another net; keep such a name
  // selectable so the row opens as listed.
  if (
    source &&
    !transitionItems.some((item) => item.value === source.transition)
  ) {
    transitionItems.unshift({
      value: source.transition,
      text: `${source.transition} (not in this net)`,
    });
  }
  const [name, setName] = useState(source?.name ?? "");
  const [description, setDescription] = useState(source?.description ?? "");
  const [transition, setTransition] = useState<string | null>(
    source?.transition ?? transitionItems[0]?.value ?? null,
  );
  const [kind, setKind] = useState<PrototypeLeverKind>(source?.kind ?? "rate");
  const [owner, setOwner] = useState(source?.owner ?? "");
  const [range, setRange] = useState(source?.range ?? "");

  return (
    <SectionList>
      <Section title="General" collapsible defaultOpen>
        <Form.Field label="Lever name" size="sm">
          <TextInput
            size="sm"
            value={name}
            onChange={setName}
          />
        </Form.Field>
        <Form.Field label="Description" size="sm">
          <TextArea
            className={css({ minHeight: "[80px]" })}
            size="sm"
            value={description}
            onChange={setDescription}
          />
        </Form.Field>
      </Section>
      <Section
        title="What the policy may change"
        tooltip="A lever is one transition and one thing about it a policy may set: its firing rate, a field of the tokens it produces, or whether it may fire at all."
        collapsible
        defaultOpen
      >
        <Form.Field label="Transition" size="sm">
          <Select
            aria-label="Transition"
            size="sm"
            value={transition}
            items={transitionItems}
            onChange={setTransition}
            placeholder="Choose a transition"
          />
        </Form.Field>
        <Form.Field label="Controls" size="sm">
          <Select
            required
            aria-label="Controls"
            size="sm"
            value={kind}
            items={LEVER_KIND_ITEMS}
            onChange={setKind}
          />
        </Form.Field>
        <Form.Field label="Allowed range" size="sm">
          <TextInput
            size="sm"
            value={range}
            onChange={setRange}
            placeholder="0 – 2 per week"
          />
        </Form.Field>
      </Section>
      <Section title="Ownership" collapsible defaultOpen>
        <Form.Field label="Decision owner" size="sm">
          <TextInput
            size="sm"
            value={owner}
            onChange={setOwner}
            placeholder="Scheduler, Purchasing, …"
          />
        </Form.Field>
      </Section>
    </SectionList>
  );
};

// -- Panel ----------------------------------------------------------------------

const titleFor = (target: PrototypeSpecificationTarget): string => {
  if (target.kind === "constraint") {
    return (
      PROTOTYPE_CONSTRAINTS.find((item) => item.id === target.id)?.name ??
      "New constraint"
    );
  }
  return (
    PROTOTYPE_LEVERS.find((item) => item.id === target.id)?.name ??
    "New policy lever"
  );
};

export const PrototypeSpecificationPanel = () => {
  const { target, close } = use(PrototypeSpecificationContext);
  const { globalMode } = use(EditorContext);

  return (
    <SimulationPanelPresence>
      {target && globalMode === "edit" ? (
        <SimulationPanel title={titleFor(target)} onClose={close}>
          <SimulationPanel.Header />
          <PrototypeBanner>
            {target.kind === "constraint"
              ? "Constraints are not part of the net yet. Nothing here is saved."
              : "Policy levers are not part of the net yet. Nothing here is saved."}
          </PrototypeBanner>
          <SimulationPanel.Body>
            <div
              className={bodyStyle}
              data-prototype-specification={target.kind}
            >
              {target.kind === "constraint" ? (
                <ConstraintForm key={target.id ?? "new"} id={target.id} />
              ) : (
                <LeverForm key={target.id ?? "new"} id={target.id} />
              )}
            </div>
          </SimulationPanel.Body>
          <SimulationPanel.Footer
            actions={
              <>
                <Button
                  variant="subtle"
                  tone="neutral"
                  size="sm"
                  onClick={close}
                >
                  Close
                </Button>
                <Button
                  variant="solid"
                  tone="neutral"
                  size="sm"
                  disabled
                  tooltip="Prototype: the net format has nowhere to save this yet."
                >
                  Save
                </Button>
              </>
            }
          />
        </SimulationPanel>
      ) : null}
    </SimulationPanelPresence>
  );
};
