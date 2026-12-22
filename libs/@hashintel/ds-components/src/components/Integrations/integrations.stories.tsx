import { useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { githubMapping } from "./fixtures.mapping";
import {
  type GitHubRecordType,
  githubSchema,
  hashTypes,
} from "./fixtures.types";
import { describeModel } from "./integration-model-util";
import { IntegrationTable } from "./integration-table";
import { Integrations, type IntegrationsProps } from "./integrations";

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

// Removes a model from the list when its trash button is clicked
const DeletableDemo = (args: IntegrationsProps) => {
  const [deletedNames, setDeletedNames] = useState<string[]>([]);

  return (
    <div className={frameStyles}>
      <Integrations
        {...args}
        models={Object.fromEntries(
          Object.entries(args.models).filter(
            ([name]) => !deletedNames.includes(name),
          ),
        )}
        onDeleteModel={(name) => setDeletedNames([...deletedNames, name])}
      />
    </div>
  );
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
