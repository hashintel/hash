import { countBy } from "lodash";
import { useMemo } from "react";

import { Button, Combobox, Form } from "@hashintel/ds-components";
import { typedActionDefinitions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { payloadKindSchemas } from "@local/hash-isomorphic-utils/flows/payload-schemas";

import { useUsers } from "../../../../../../../components/hooks/use-users";

import type { EntityId } from "@blockprotocol/type-system";
import type { FlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";
import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";

const peopleSchema = payloadKindSchemas.EntityId.array();
const expiryDays =
  typedActionDefinitions.askAPerson.awaitsDecision.expiresAfterSeconds /
  (24 * 60 * 60);

export const PeopleField = ({
  editor,
  stepId,
  source,
  problems,
}: {
  editor: FlowEditor;
  stepId: string;
  source: Extract<StepInputSource, { kind: "constant" }> | undefined;
  problems: { message: string }[];
}) => {
  const { users, error, loading, refetch } = useUsers();
  const { items, names } = useMemo(() => {
    const people = (users ?? []).filter(
      ({ accountSignupComplete }) => accountSignupComplete,
    );
    const nameCounts = countBy(people, ({ displayName }) => displayName);
    const labels = new Map<EntityId, string>();
    const options = people.map(({ entity, displayName, shortname }) => {
      const value = entity.metadata.recordId.entityId;
      const handle = `@${shortname}`;
      labels.set(
        value,
        displayName && nameCounts[displayName] === 1 ? displayName : handle,
      );
      return { value, text: `${displayName} (${handle})` };
    });
    return { items: options, names: labels };
  }, [users]);
  const errors = problems.map(({ message }) => message);
  const selected = !source
    ? []
    : source.payload.kind === "EntityId"
      ? peopleSchema.safeParse(source.payload.value).data
      : undefined;

  const directoryUnavailable = !loading && (!users || !!error);
  const missingPeople = selected?.some((id) => !names.has(id));
  if (directoryUnavailable || !selected || (missingPeople && !loading)) {
    return (
      <Form.Field
        size="sm"
        layout="inline"
        label="People"
        errors={errors.length ? errors : undefined}
        descriptionBottom={
          directoryUnavailable
            ? "Couldn't load people. Your selection hasn't changed."
            : "Some people couldn't be loaded. Clearing the list asks the user the flow runs as."
        }
      >
        {directoryUnavailable ? (
          <Button size="sm" variant="subtle" onClick={() => refetch()}>
            Retry
          </Button>
        ) : (
          <Button
            size="sm"
            variant="subtle"
            onClick={() => editor.setInputSource(stepId, "assignees", null)}
          >
            Clear people
          </Button>
        )}
      </Form.Field>
    );
  }

  const waitingForPeople = loading && (!users || !!missingPeople);
  const hint =
    selected.length === 0
      ? "Asks the user the flow runs as. "
      : selected.length > 1
        ? "The first answer counts. "
        : "";
  return (
    <Form.Field
      size="sm"
      layout="inline"
      label="People"
      errors={errors.length ? errors : undefined}
      descriptionBottom={`${hint}This step fails if no one answers within ${expiryDays} days.`}
    >
      <Combobox<EntityId>
        size="sm"
        multiple
        loading={waitingForPeople}
        disabled={waitingForPeople}
        clearInputOnSelect
        renderSelectedItem={(id) => names.get(id)}
        aria-label="People"
        placeholder={waitingForPeople ? "Loading people…" : "Choose people"}
        items={items}
        emptyState="No users found"
        value={waitingForPeople ? [] : selected}
        onChange={(ids) =>
          editor.setInputSource(
            stepId,
            "assignees",
            ids.length
              ? { kind: "constant", payload: { kind: "EntityId", value: ids } }
              : null,
          )
        }
      />
    </Form.Field>
  );
};
