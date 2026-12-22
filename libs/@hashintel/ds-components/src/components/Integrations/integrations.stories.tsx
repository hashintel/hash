import { useRef, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { noop } from "../../util/noop";
import { Button } from "../Button/button";
import { EllipsisMenu } from "../Menu/ellipsis-menu";
import { githubMapping } from "./fixtures.mapping";
import {
  type GitHubRecordType,
  githubSchema,
  hashTypes,
} from "./fixtures.types";
import {
  IntegrationChat,
  type IntegrationChatMessage,
} from "./integration-chat";
import { describeModel } from "./integration-model-util";
import { IntegrationTable } from "./integration-table";
import {
  Integrations,
  type IntegrationsProps,
  type IntegrationsView,
} from "./integrations";

import type { Meta, StoryObj } from "@storybook/react-vite";

// As tall as the page, less the padding around a story, so that the two
// columns scroll in it
const frameStyles = css({
  height: "[calc(100vh - 3em)]",
});

const examplesStyles = css({
  maxWidth: "[720px]",
});

// One kind of mapping each, with the rows of the GitHub mapping that show it
const examples: { label: string; model: GitHubRecordType; rowIds: string[] }[] =
  [
    {
      label: "One-to-one, with the same name, data type and value",
      model: "issue",
      rowIds: ["title"],
    },
    {
      label: "One-to-many: one field to two result fields",
      model: "repository",
      rowIds: ["name"],
    },
    {
      label: "Link between two result entities",
      model: "issue",
      rowIds: ["authorId"],
    },
    {
      label: "Join table to many-to-many links",
      model: "projectItem",
      rowIds: ["projectId", "contentId"],
    },
    {
      label: "Key and lookup table to one result field",
      model: "repository",
      rowIds: ["licenseKey"],
    },
    { label: "Object field", model: "pullRequest", rowIds: ["head"] },
    {
      label: "JSON field",
      model: "repository",
      rowIds: ["customProperties"],
    },
    { label: "Array field", model: "repository", rowIds: ["topics"] },
    {
      label: "One field through a transformation",
      model: "label",
      rowIds: ["color"],
    },
    {
      label: "Several fields through a transformation",
      model: "pullRequest",
      rowIds: ["additions"],
    },
    {
      label: "Two fields to a value and its data type",
      model: "projectItem",
      rowIds: ["estimate", "estimateUnit"],
    },
    {
      label: "Field of several types, routed by type",
      model: "issue",
      rowIds: ["size"],
    },
    {
      label: "Field transformed into several types, then routed by type",
      model: "issue",
      rowIds: ["priority"],
    },
    {
      label: "Mapping that gives the wrong data type",
      model: "milestone",
      rowIds: ["dueOn"],
    },
    {
      label: "Source type wider than the result type",
      model: "repository",
      rowIds: ["stargazerCount"],
    },
    {
      label: "Source field that is not mapped",
      model: "repository",
      rowIds: ["forkCount"],
    },
  ];

const exampleRows = examples.flatMap(({ label, model, rowIds }, index) => {
  const rows = describeModel(
    githubSchema[model],
    githubMapping[model],
    hashTypes,
  );

  return rowIds.map((rowId, rowIndex) => {
    const row = rows.find((candidate) => candidate.id === rowId);

    if (!row) {
      throw new Error(`The ${model} model has no row ${rowId}`);
    }

    return {
      ...row,
      id: `${model}.${rowId}`,
      label: rowIndex === 0 ? `${index + 1}. ${label}` : undefined,
      // Rows come from several models, so each field says which is its own.
      field: { ...row.field, name: `${model}.${row.field.name}` },
    };
  });
});

const meta = {
  title: "Components/Integrations",
  component: Integrations,
  args: {
    models: githubSchema,
    mapping: githubMapping,
    hashTypes,
  },
} satisfies Meta<IntegrationsProps>;

export default meta;

type Story = StoryObj<IntegrationsProps>;

// Removes a model or a result when its trash button is clicked
const DeletableDemo = (args: IntegrationsProps) => {
  const [deletedNames, setDeletedNames] = useState<string[]>([]);
  const [deletedResultIds, setDeletedResultIds] = useState<string[]>([]);

  return (
    <div className={frameStyles}>
      <Integrations
        {...args}
        models={Object.fromEntries(
          Object.entries(args.models).filter(
            ([name]) => !deletedNames.includes(name),
          ),
        )}
        // A deleted result takes with it every mapping that makes it
        mapping={Object.fromEntries(
          Object.entries(args.mapping).map(([name, mappings]) => [
            name,
            mappings.filter(
              (mapping) =>
                !deletedResultIds.includes(
                  mapping.kind === "entity"
                    ? mapping.entityTypeId
                    : mapping.linkEntityTypeId,
                ),
            ),
          ]),
        )}
        onDeleteModel={(name) => setDeletedNames([...deletedNames, name])}
        onDeleteResult={(id) => setDeletedResultIds([...deletedResultIds, id])}
      />
    </div>
  );
};

const chatSuggestions = [
  "Fix the mapping errors",
  "Map the License model",
  "Stop importing bots",
];

// The edit button and the chat window it opens. Nothing reads the messages:
// each gets the same reply after a moment, to show how a reply looks
const EditChatDemo = () => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<IntegrationChatMessage[]>([]);
  const [pending, setPending] = useState(false);

  const send = (text: string) => {
    setMessages((sent) => [
      ...sent,
      { id: String(sent.length), role: "user", text },
    ]);
    setPending(true);
    window.setTimeout(() => {
      setMessages((sent) => [
        ...sent,
        {
          id: String(sent.length),
          role: "assistant",
          text: "This prototype can’t change the integration yet.",
        },
      ]);
      setPending(false);
    }, 1200);
  };

  return (
    <>
      <Button
        ref={buttonRef}
        variant="ghost"
        size="sm"
        iconName="edit"
        tooltip="Edit"
        aria-label="Edit"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <IntegrationChat
          triggerRef={buttonRef}
          messages={messages}
          pending={pending}
          suggestions={chatSuggestions}
          onSend={send}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
};

// Switches between the views, in a bar with a heading for each side, a search
// button and a menu that do nothing, and the edit button
const SwitchableDemo = (args: IntegrationsProps) => {
  const [view, setView] = useState<IntegrationsView>(args.view ?? "source");

  return (
    <DeletableDemo
      {...args}
      view={view}
      onViewChange={setView}
      sourceTitle="GitHub"
      resultTitle="HASH"
      barStart={
        <Button
          variant="ghost"
          size="sm"
          iconName="search"
          tooltip="Search"
          aria-label="Search"
        />
      }
      barEnd={
        <>
          <EditChatDemo />
          <EllipsisMenu
            variant="ghost"
            size="sm"
            items={[
              { text: "View DBT schema", onClick: noop },
              { text: "View model graph", onClick: noop },
            ]}
          />
        </>
      }
    />
  );
};

export const GithubIntegration: Story = {
  name: "Github integration",
  render: (args: IntegrationsProps) => <SwitchableDemo {...args} />,
};

export const GithubSource: Story = {
  name: "Github source",
  render: (args: IntegrationsProps) => <DeletableDemo {...args} />,
};

export const GithubResult: Story = {
  name: "Github result",
  args: { view: "result" },
  render: (args: IntegrationsProps) => <DeletableDemo {...args} />,
};

export const SeveralUnmappedModels: Story = {
  args: {
    mapping: { ...githubMapping, bot: [], label: [], milestone: [] },
  },
  render: (args: IntegrationsProps) => <DeletableDemo {...args} />,
};

export const Examples: Story = {
  render: () => (
    <div className={examplesStyles}>
      <IntegrationTable
        title="Mapping examples"
        rows={exampleRows}
        defaultExpanded
      />
    </div>
  ),
};
