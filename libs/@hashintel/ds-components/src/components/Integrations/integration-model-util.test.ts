import { describe, expect, it } from "vitest";

import { githubMapping } from "./fixtures.mapping";
import {
  type GitHubRecordType,
  githubSchema,
  hashEntityTypes,
  hashPropertyTypes,
  hashTypes,
  type SourceFieldSchema,
} from "./fixtures.types";
import {
  describeFieldMappings,
  describeFieldType,
  describeModel,
  describeModelErrors,
  describeResults,
  describeSizingFields,
  isModelMapped,
  pickSizingFields,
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

describe("describeModelErrors", () => {
  const errorsOf = (modelName: GitHubRecordType) =>
    describeModelErrors(
      githubSchema[modelName],
      githubMapping[modelName],
      hashTypes,
    );

  it("reports a required property that no field is mapped to, against the result alone", () => {
    expect(errorsOf("project")).toEqual([
      {
        message: "Project requires Status, but no field is mapped to it.",
        propertyTypeId: hashPropertyTypes.status.$id,
        resultId: hashEntityTypes.project.$id,
      },
    ]);
  });

  it("reports a field whose values the property cannot store, against the field", () => {
    expect(errorsOf("milestone")).toEqual([
      {
        message:
          "dueOn holds date and time values, but Due Date takes Date values.",
        fieldName: "dueOn",
        propertyTypeId: hashPropertyTypes.dueDate.$id,
        resultId: hashEntityTypes.milestone.$id,
      },
    ]);
  });

  it("reports a field that the property can store only some values of", () => {
    expect(errorsOf("repository")).toEqual([
      {
        message:
          "stargazerCount can hold text values, but Star Count takes only Integer values.",
        fieldName: "stargazerCount",
        propertyTypeId: hashPropertyTypes.starCount.$id,
        resultId: hashEntityTypes.repository.$id,
      },
    ]);
  });

  it("finds no fault in the other models", () => {
    const faulty = ["project", "milestone", "repository"];

    expect(
      Object.keys(githubSchema)
        .filter((modelName) => !faulty.includes(modelName))
        .flatMap((modelName) => errorsOf(modelName as GitHubRecordType)),
    ).toEqual([]);
  });

  it("does not check a field that goes through a transform", () => {
    const mappings = githubMapping.milestone.map((mapping) => ({
      ...mapping,
      rules: mapping.rules.map((rule) =>
        rule.sources.includes("dueOn")
          ? { ...rule, transform: "(dueOn) => dueOn?.slice(0, 10)" }
          : rule,
      ),
    }));

    expect(
      describeModelErrors(githubSchema.milestone, mappings, hashTypes),
    ).toEqual([]);
  });
});

describe("describeResults", () => {
  it("lists each HASH type once, in the order the models first use them", () => {
    const { results } = describeResults(githubSchema, githubMapping, hashTypes);

    expect(results.map((result) => `${result.title} (${result.kind})`)).toEqual(
      [
        "GitHub Account (entity)",
        "Person (entity)",
        "Repository (entity)",
        "Label (entity)",
        "Milestone (entity)",
        "Issue (entity)",
        "Pull Request (entity)",
        "Project (entity)",
        "Tracks (link)",
      ],
    );
  });

  it("counts the properties and links of each type that the mappings set", () => {
    const { results } = describeResults(githubSchema, githubMapping, hashTypes);

    expect(
      Object.fromEntries(
        results.map((result) => [
          result.title,
          `${result.mappedFieldCount}/${result.fieldCount}`,
        ]),
      ),
    ).toEqual({
      "GitHub Account": "10/10",
      Person: "2/4",
      Repository: "16/16",
      Label: "3/3",
      Milestone: "6/7",
      Issue: "16/16",
      "Pull Request": "19/19",
      Project: "8/9",
      Tracks: "2/2",
    });
  });

  it("counts a link as set by the model whose records are those links", () => {
    const { projectItem: _projectItem, ...otherModels } = githubSchema;
    const { results } = describeResults(otherModels, githubMapping, hashTypes);
    const project = results.find((result) => result.title === "Project");

    // Without the project items, nothing makes the links from a project.
    expect(project?.mappedFieldCount).toBe(7);
    expect(project?.fieldCount).toBe(9);
  });

  describe("the rows of a result", () => {
    const { results } = describeResults(githubSchema, githubMapping, hashTypes);
    // Each row as its field, then each line beside it.
    const rowsOfResult = (title: string) =>
      Object.fromEntries(
        (results.find((result) => result.title === title)?.rows ?? []).map(
          (row) => [`${row.field.name} (${row.field.type})`, show(row.results)],
        ),
      );

    it("lists its properties and then its links, each beside the source fields mapped to it", () => {
      expect(rowsOfResult("Person")).toEqual({
        "Name (Text)": ["[User] `name` `login` combined"],
        "Description (Text)": [],
        "Email (Email list)": ["[User] `email` transformed"],
        "Affiliated With (Link to Institution)": [],
      });
    });

    it("has a line for each model that sets a field", () => {
      expect(rowsOfResult("GitHub Account")["Username (Text)"]).toEqual([
        "[User] `login`",
        "[Bot] `login`",
        "[Organization] `login`",
      ]);
    });

    it("says how a value is routed and which data type it takes", () => {
      expect(rowsOfResult("Issue")["Story Points (Integer)"]).toEqual([
        "[Issue] `size` if number",
      ]);
      expect(rowsOfResult("Issue")["Priority Label (Text)"]).toEqual([
        "[Issue] `priority` transformed if text",
      ]);
      expect(rowsOfResult("Tracks")["Estimate (Hours or Days)"]).toEqual([
        "[Project item] `estimate` as [Hours] or [Days] by `estimateUnit`",
      ]);
    });

    it("counts a link as made from either end, or by a model whose records are the links", () => {
      const project = rowsOfResult("Project");
      const repository = rowsOfResult("Repository");

      expect(project["Owned By (Link to GitHub Account)"]).toEqual([
        "[Project] `ownerId`",
      ]);
      expect(project["Tracks (Link to Issue or Pull Request)"]).toEqual([
        "[Project item] `projectId` `contentId`",
      ]);
      expect(
        repository["Has (Link to Issue, Pull Request, Label, or Milestone)"],
      ).toEqual([
        "[Label] `repositoryId`",
        "[Milestone] `repositoryId`",
        "[Issue] `repositoryId`",
        "[Pull request] `repositoryId`",
      ]);
    });

    it("says which properties are required", () => {
      const requiredFields = (title: string) =>
        results
          .find((result) => result.title === title)
          ?.rows.filter((row) => row.field.required)
          .map((row) => row.field.name);

      expect(requiredFields("Project")).toEqual(["Title", "Status"]);
      expect(requiredFields("Tracks")).toEqual([]);
    });

    it("marks the row of each property that a fault concerns", () => {
      const faultyRows = (title: string) =>
        results
          .find((result) => result.title === title)
          ?.rows.filter((row) => row.invalid)
          .map((row) => row.field.name);

      expect(faultyRows("Milestone")).toEqual(["Due Date"]);
      expect(faultyRows("Repository")).toEqual(["Star Count"]);
      expect(faultyRows("Project")).toEqual(["Status"]);
      expect(faultyRows("Issue")).toEqual([]);
    });
  });

  it("gives each result the faults of the mappings that make it", () => {
    const { results } = describeResults(githubSchema, githubMapping, hashTypes);

    expect(
      Object.fromEntries(
        results
          .filter((result) => result.errors.length > 0)
          .map((result) => [result.title, result.errors]),
      ),
    ).toEqual({
      Repository: [
        "stargazerCount can hold text values, but Star Count takes only Integer values.",
      ],
      Milestone: [
        "dueOn holds date and time values, but Due Date takes Date values.",
      ],
      Project: ["Project requires Status, but no field is mapped to it."],
    });
  });

  it("names the model of a faulty field when several models make the result", () => {
    // Puts the text of a bot's ID into a property that takes whole numbers.
    const { results } = describeResults(
      githubSchema,
      {
        ...githubMapping,
        bot: githubMapping.bot.map((mapping) => ({
          ...mapping,
          rules: [
            ...mapping.rules,
            {
              sources: ["id"],
              targets: [{ propertyTypeId: hashPropertyTypes.starCount.$id }],
            },
          ],
        })),
      },
      hashTypes,
    );

    expect(
      results.find((result) => result.title === "GitHub Account")?.errors,
    ).toEqual([
      "Bot: id holds text values, but Star Count takes Integer values.",
    ]);
  });

  it("joins each model to every result it feeds", () => {
    const { results, connections } = describeResults(
      githubSchema,
      githubMapping,
      hashTypes,
    );
    const titles = new Map(results.map((result) => [result.id, result.title]));

    expect(
      connections.map(
        ({ modelName, resultId }) => `${modelName} > ${titles.get(resultId)}`,
      ),
    ).toEqual([
      "user > GitHub Account",
      "user > Person",
      "bot > GitHub Account",
      "organization > GitHub Account",
      "repository > Repository",
      "label > Label",
      "milestone > Milestone",
      "issue > Issue",
      "pullRequest > Pull Request",
      "project > Project",
      "projectItem > Tracks",
    ]);
  });

  it("leaves out a result that only a mapping with no rules would make", () => {
    const { results, connections } = describeResults(
      { label: githubSchema.label },
      {
        label: githubMapping.label.map((mapping) => ({
          ...mapping,
          rules: [],
        })),
      },
      hashTypes,
    );

    expect(results).toEqual([]);
    expect(connections).toEqual([]);
  });
});

describe("describeSizingFields", () => {
  it("gives the longest field names of any model, and each type a field has", () => {
    const fields = describeSizingFields({
      label: githubSchema.label,
      milestone: githubSchema.milestone,
    });

    expect(fields).toEqual([
      { name: "repositoryId", type: "" },
      { name: "description", type: "" },
      { name: "createdAt", type: "" },
      { name: "closedAt", type: "" },
      { name: "number", type: "" },
      { name: "", type: "Text" },
      { name: "", type: "ID" },
      { name: "", type: "Number" },
      { name: "", type: "Date and time" },
    ]);
  });

  it("gives nothing for no models", () => {
    expect(describeSizingFields({})).toEqual([]);
  });

  it("keeps the mark of a required field on the name it picks", () => {
    expect(
      pickSizingFields([
        { name: "Title", type: "Text", required: true },
        { name: "Description", type: "Text" },
      ]),
    ).toEqual([
      { name: "Description", type: "" },
      { name: "Title", type: "", required: true },
      { name: "", type: "Text" },
    ]);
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
