import { describe, expect, it } from "vitest";

import { githubMapping } from "./fixtures.mapping";
import {
  type GitHubRecordType,
  githubSchema,
  hashTypes,
  type SourceFieldSchema,
} from "./fixtures.types";
import {
  describeFieldMappings,
  describeFieldType,
  describeModel,
  isModelMapped,
} from "./integration-model-util";

import type { IntegrationTablePart } from "./integration-table";

const typeOf = (modelName: GitHubRecordType, fieldName: string) => {
  const fields: Record<string, SourceFieldSchema> =
    githubSchema[modelName].fields;
  const fieldSchema = fields[fieldName];

  if (!fieldSchema) {
    throw new Error(`${modelName} has no field ${fieldName}`);
  }

  return describeFieldType(fieldSchema);
};

// Writes chips as `[Label]` and field names in backticks.
const show = (lines: IntegrationTablePart[][]) =>
  lines.map((line) =>
    line
      .map((part) => {
        if (part.kind === "text") {
          return part.text;
        }

        return part.kind === "field" ? `\`${part.text}\`` : `[${part.label}]`;
      })
      .join(" "),
  );

const resultsOf = (modelName: GitHubRecordType, fieldName: string) =>
  show(
    describeFieldMappings({
      fieldName,
      mappings: githubMapping[modelName],
      hashTypes,
    }),
  );

const rowsOf = (modelName: GitHubRecordType) =>
  describeModel(githubSchema[modelName], githubMapping[modelName], hashTypes);

describe("describeFieldType", () => {
  it("names plain and formatted values", () => {
    expect(typeOf("issue", "title")).toBe("Text");
    expect(typeOf("issue", "number")).toBe("Number");
    expect(typeOf("pullRequest", "isDraft")).toBe("Boolean");
    expect(typeOf("issue", "url")).toBe("URL");
    expect(typeOf("issue", "createdAt")).toBe("Date and time");
    expect(typeOf("user", "email")).toBe("Email");
  });

  it("names references, lists, objects and JSON", () => {
    expect(typeOf("issue", "authorId")).toBe("ID");
    expect(typeOf("issue", "assigneeIds")).toBe("ID list");
    expect(typeOf("repository", "topics")).toBe("Text list");
    expect(typeOf("pullRequest", "head")).toBe("Object");
    expect(typeOf("repository", "customProperties")).toBe("JSON");
  });

  it("names each type that a field can hold", () => {
    expect(typeOf("repository", "stargazerCount")).toBe("Number or text");
  });
});

describe("describeFieldMappings", () => {
  it("returns nothing for a field that no rule uses", () => {
    expect(resultsOf("repository", "forkCount")).toEqual([]);
    expect(resultsOf("license", "name")).toEqual([]);
  });

  it("shows a simple mapping as the result and the property alone", () => {
    expect(resultsOf("issue", "title")).toEqual(["[Issue] [Title]"]);
    expect(
      describeFieldMappings({
        fieldName: "title",
        mappings: githubMapping.issue,
        hashTypes,
      }),
    ).toEqual([
      [
        { kind: "entity", label: "Issue" },
        { kind: "property", label: "Title" },
      ],
    ]);
  });

  it("gives each property of a mapping to several its own line", () => {
    expect(resultsOf("repository", "name")).toEqual([
      "[Repository] [Name]",
      "[Repository] [Shortname]",
    ]);
  });

  it("names the part of an object that is used", () => {
    expect(resultsOf("pullRequest", "head")).toEqual([
      "`ref` [Pull Request] [Source Branch]",
    ]);
  });

  it("names the field that a lookup reads", () => {
    expect(resultsOf("repository", "licenseKey")).toEqual([
      "Lookup `license.name` [Repository] [License]",
    ]);
  });

  it("marks a transform of one field or of several", () => {
    expect(resultsOf("label", "color")).toEqual([
      "Transformed [Label] [Color]",
    ]);
    expect(resultsOf("pullRequest", "deletions")).toEqual([
      "Combined with `additions` [Pull Request] [Lines Changed]",
    ]);
  });

  it("states the type of value that each property takes", () => {
    expect(resultsOf("issue", "size")).toEqual([
      "If number [Issue] [Story Points]",
      "If text [Issue] [Size]",
    ]);
    expect(resultsOf("issue", "priority")).toEqual([
      "Transformed, if number [Issue] [Priority]",
      "Transformed, if text [Issue] [Priority Label]",
    ]);
  });

  it("shows both fields of a value whose data type another field chooses", () => {
    expect(resultsOf("projectItem", "estimate")).toEqual([
      "[Tracks] [Estimate] as [Hours] or [Days] by `estimateUnit`",
    ]);
    expect(resultsOf("projectItem", "estimateUnit")).toEqual([
      "Data type of [Tracks] [Estimate]",
    ]);
  });

  it("shows a link with the entity at its other end", () => {
    expect(resultsOf("issue", "authorId")).toEqual([
      "[Issue] [Authored By] to [GitHub Account]",
    ]);
    expect(resultsOf("issue", "repositoryId")).toEqual([
      "[Issue] [Has] from [Repository]",
    ]);
    expect(
      describeFieldMappings({
        fieldName: "authorId",
        mappings: githubMapping.issue,
        hashTypes,
      })[0]?.map((part) => part.kind),
    ).toEqual(["entity", "link", "text", "entity"]);
  });

  it("shows the two ends of a model that becomes a link", () => {
    expect(resultsOf("projectItem", "projectId")).toEqual([
      "[Tracks] from [Project]",
    ]);
    expect(resultsOf("projectItem", "contentId")).toEqual([
      "[Tracks] to [Issue] or [Pull Request]",
    ]);
    expect(resultsOf("projectItem", "status")).toEqual(["[Tracks] [Status]"]);
  });

  it("names the result on each line for a model with several results", () => {
    expect(resultsOf("user", "name")).toEqual([
      "[GitHub Account] [Name]",
      "Combined with `login` [Person] [Name]",
    ]);
    expect(resultsOf("user", "id")).toEqual([
      "[GitHub Account] [Owned By] to [Person]",
    ]);
  });
});

describe("describeModel", () => {
  it("lists every field, in order", () => {
    const rows = rowsOf("label");

    expect(rows.map((row) => row.field.name)).toEqual(
      Object.keys(githubSchema.label.fields),
    );
    expect(rows[2]).toEqual({
      id: "name",
      field: { name: "name", type: "Text" },
      results: [
        [
          { kind: "entity", label: "Label" },
          { kind: "property", label: "Name" },
        ],
      ],
    });
  });
});

describe("isModelMapped", () => {
  it("is true of a model with a mapped field", () => {
    expect(
      isModelMapped(githubSchema.label, githubMapping.label, hashTypes),
    ).toBe(true);
  });

  it("is false of a model with no mappings", () => {
    expect(isModelMapped(githubSchema.label, [], hashTypes)).toBe(false);
  });

  it("is false of a model whose mappings have no rules", () => {
    expect(
      isModelMapped(
        githubSchema.label,
        githubMapping.label.map((mapping) => ({ ...mapping, rules: [] })),
        hashTypes,
      ),
    ).toBe(false);
  });
});
