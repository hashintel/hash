/**
 * How GitHub records become HASH entities and links.
 *
 * Each kind of record has a list of results: usually one entity, but a record
 * can be split into several, or become a link, or produce nothing. Each result
 * has rules, and a rule carries one or more source values to one or more
 * targets, optionally through a lookup or a transform.
 *
 * A source field that no rule names is not imported. A rule whose source
 * values are all null sets nothing.
 */
import {
  type GitHubRecordType,
  type GitHubRecordTypes,
  hashDataTypes,
  hashEntityTypes,
  hashLinkEntityTypes,
  hashPropertyTypes,
  type VersionedUrl,
} from "./fixtures.types";

/**
 * A field of a record, or a dot-separated path into one of its object or JSON
 * fields.
 */
export type FieldPath<Source> = {
  [Field in keyof Source & string]: NonNullable<
    Source[Field]
  > extends infer Value
    ? Value extends readonly unknown[]
      ? Field
      : Value extends object
        ? string extends keyof Value
          ? Field | `${Field}.${string}`
          : Field | `${Field}.${FieldPath<Value>}`
        : Field
    : never;
}[keyof Source & string];

/**
 * Replaces a source value with a value from the record it identifies in
 * another kind of record, which serves as a lookup table.
 */
export type Lookup = {
  [RecordType in GitHubRecordType]: {
    recordType: RecordType;
    /** The field of the lookup table that the source value is matched against. */
    keyField: keyof GitHubRecordTypes[RecordType] & string;
    /** The field of the matching row whose value is used. */
    valueField: keyof GitHubRecordTypes[RecordType] & string;
  };
}[GitHubRecordType];

/**
 * The types below take the paths that a mapping may name. `FieldPath` gives
 * the paths of one kind of record. Without it, any path is allowed.
 */

export type PropertyTarget<Path extends string = string> = {
  propertyTypeId: VersionedUrl;
  /**
   * The data type of the value, for a property type that allows several. It
   * is either fixed, or chosen by the value of another field of the record.
   */
  dataTypeId?:
    | VersionedUrl
    | { field: Path; byValue: Record<string, VersionedUrl> };
  /**
   * Limits the target to values of one type, so that a rule can send values of
   * different types to different properties.
   */
  whenType?: "boolean" | "number" | "string";
};

/**
 * Makes a link for each ID in the source value. A link runs between the
 * result's entity and whichever entity of the identified record the link type
 * allows at the other end.
 */
export type LinkTarget = {
  linkEntityTypeId: VersionedUrl;
  /** An outgoing link starts at the result's entity. An incoming one ends there. */
  direction: "outgoing" | "incoming";
};

export type MappingRule<Path extends string = string> = {
  sources: [Path, ...Path[]];
  /** Applies to a rule with one source, before any transform. */
  lookup?: Lookup;
  /**
   * JavaScript source of an arrow function that receives the source values in
   * order and returns the value for the targets. Without one, a rule passes on
   * its single source value as it is.
   */
  transform?: string;
  targets: (PropertyTarget<Path> | LinkTarget)[];
};

/** Each record becomes an entity. */
export type EntityMapping<Path extends string = string> = {
  kind: "entity";
  entityTypeId: VersionedUrl;
  rules: MappingRule<Path>[];
};

/**
 * Each record becomes a link between the entities of two other records, as
 * the rows of a join table do.
 */
export type LinkEntityMapping<Path extends string = string> = {
  kind: "link";
  linkEntityTypeId: VersionedUrl;
  /** The fields that hold the IDs of the records the link runs from and to. */
  fromField: Path;
  toField: Path;
  rules: MappingRule<Path>[];
};

export type ResultMapping<Path extends string = string> =
  | EntityMapping<Path>
  | LinkEntityMapping<Path>;

export type GitHubMapping = {
  [RecordType in GitHubRecordType]: ResultMapping<
    FieldPath<GitHubRecordTypes[RecordType]>
  >[];
};

/**
 * The mapping holds three faults on purpose, to give a UI something to report:
 * a project has no rule for its required Status, a milestone's `dueOn` puts a
 * date-time into a Date, and a repository's `stargazerCount` puts values that
 * can be text into an Integer.
 */
export const githubMapping: GitHubMapping = {
  user: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.githubAccount.$id,
      rules: [
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.profileUrl.$id }],
        },
        {
          sources: ["login"],
          targets: [{ propertyTypeId: hashPropertyTypes.username.$id }],
        },
        {
          sources: ["name"],
          targets: [{ propertyTypeId: hashPropertyTypes.name.$id }],
        },
        {
          sources: ["bio"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["email"],
          targets: [{ propertyTypeId: hashPropertyTypes.email.$id }],
        },
        {
          sources: ["location"],
          targets: [{ propertyTypeId: hashPropertyTypes.location.$id }],
        },
        {
          sources: ["websiteUrl"],
          targets: [{ propertyTypeId: hashPropertyTypes.websiteUrl.$id }],
        },
        {
          sources: ["avatarUrl"],
          targets: [{ propertyTypeId: hashPropertyTypes.avatarUrl.$id }],
        },
        // A record's own ID links two entities that are made from it.
        {
          sources: ["id"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
              direction: "outgoing",
            },
          ],
        },
      ],
    },
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.person.$id,
      rules: [
        {
          sources: ["name", "login"],
          transform: "(name, login) => name ?? login",
          targets: [{ propertyTypeId: hashPropertyTypes.name.$id }],
        },
        {
          sources: ["email"],
          transform: "(email) => [email]",
          targets: [{ propertyTypeId: hashPropertyTypes.email.$id }],
        },
      ],
    },
  ],
  bot: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.githubAccount.$id,
      rules: [
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.profileUrl.$id }],
        },
        {
          sources: ["login"],
          targets: [{ propertyTypeId: hashPropertyTypes.username.$id }],
        },
        {
          sources: ["avatarUrl"],
          targets: [{ propertyTypeId: hashPropertyTypes.avatarUrl.$id }],
        },
      ],
    },
  ],
  organization: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.githubAccount.$id,
      rules: [
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.profileUrl.$id }],
        },
        {
          sources: ["login"],
          targets: [{ propertyTypeId: hashPropertyTypes.username.$id }],
        },
        {
          sources: ["name"],
          targets: [{ propertyTypeId: hashPropertyTypes.name.$id }],
        },
        {
          sources: ["description"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["email"],
          targets: [{ propertyTypeId: hashPropertyTypes.email.$id }],
        },
        {
          sources: ["location"],
          targets: [{ propertyTypeId: hashPropertyTypes.location.$id }],
        },
        {
          sources: ["websiteUrl"],
          targets: [{ propertyTypeId: hashPropertyTypes.websiteUrl.$id }],
        },
        {
          sources: ["avatarUrl"],
          targets: [{ propertyTypeId: hashPropertyTypes.avatarUrl.$id }],
        },
        {
          sources: ["memberIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.isMemberOf.$id,
              direction: "incoming",
            },
          ],
        },
      ],
    },
  ],
  // A lookup table only: `repository.licenseKey` reads from it.
  license: [],
  repository: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.repository.$id,
      rules: [
        {
          sources: ["name"],
          targets: [
            { propertyTypeId: hashPropertyTypes.name.$id },
            { propertyTypeId: hashPropertyTypes.shortname.$id },
          ],
        },
        {
          sources: ["description"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.url.$id }],
        },
        {
          sources: ["homepageUrl"],
          targets: [{ propertyTypeId: hashPropertyTypes.websiteUrl.$id }],
        },
        {
          sources: ["visibility"],
          targets: [{ propertyTypeId: hashPropertyTypes.visibility.$id }],
        },
        {
          sources: ["isArchived"],
          targets: [{ propertyTypeId: hashPropertyTypes.archived.$id }],
        },
        {
          sources: ["primaryLanguage"],
          targets: [
            { propertyTypeId: hashPropertyTypes.programmingLanguage.$id },
          ],
        },
        {
          sources: ["licenseKey"],
          lookup: {
            recordType: "license",
            keyField: "key",
            valueField: "name",
          },
          targets: [{ propertyTypeId: hashPropertyTypes.license.$id }],
        },
        {
          sources: ["topics"],
          targets: [{ propertyTypeId: hashPropertyTypes.topic.$id }],
        },
        {
          sources: ["stargazerCount"],
          targets: [{ propertyTypeId: hashPropertyTypes.starCount.$id }],
        },
        {
          sources: ["customProperties"],
          targets: [{ propertyTypeId: hashPropertyTypes.customMetadata.$id }],
        },
        {
          sources: ["createdAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.createdAt.$id }],
        },
        {
          sources: ["updatedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.updatedAt.$id }],
        },
        {
          sources: ["ownerId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
              direction: "outgoing",
            },
          ],
        },
      ],
    },
  ],
  label: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.label.$id,
      rules: [
        {
          sources: ["name"],
          targets: [{ propertyTypeId: hashPropertyTypes.name.$id }],
        },
        {
          sources: ["description"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["color"],
          transform: "(color) => '#' + color",
          targets: [{ propertyTypeId: hashPropertyTypes.color.$id }],
        },
        {
          sources: ["repositoryId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.has.$id,
              direction: "incoming",
            },
          ],
        },
      ],
    },
  ],
  milestone: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.milestone.$id,
      rules: [
        {
          sources: ["title"],
          targets: [{ propertyTypeId: hashPropertyTypes.title.$id }],
        },
        {
          sources: ["description"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["state"],
          targets: [{ propertyTypeId: hashPropertyTypes.status.$id }],
        },
        {
          sources: ["dueOn"],
          targets: [{ propertyTypeId: hashPropertyTypes.dueDate.$id }],
        },
        {
          sources: ["createdAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.createdAt.$id }],
        },
        {
          sources: ["closedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.closedAt.$id }],
        },
        {
          sources: ["repositoryId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.has.$id,
              direction: "incoming",
            },
          ],
        },
      ],
    },
  ],
  issue: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.issue.$id,
      rules: [
        {
          sources: ["title"],
          targets: [{ propertyTypeId: hashPropertyTypes.title.$id }],
        },
        {
          sources: ["number"],
          targets: [{ propertyTypeId: hashPropertyTypes.number.$id }],
        },
        {
          sources: ["body"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.url.$id }],
        },
        {
          sources: ["state"],
          targets: [{ propertyTypeId: hashPropertyTypes.status.$id }],
        },
        {
          sources: ["size"],
          targets: [
            {
              propertyTypeId: hashPropertyTypes.storyPoints.$id,
              whenType: "number",
            },
            { propertyTypeId: hashPropertyTypes.size.$id, whenType: "string" },
          ],
        },
        {
          sources: ["priority"],
          transform:
            "(priority) => (Number.isNaN(Number(priority)) ? priority : Number(priority))",
          targets: [
            {
              propertyTypeId: hashPropertyTypes.priority.$id,
              whenType: "number",
            },
            {
              propertyTypeId: hashPropertyTypes.priorityLabel.$id,
              whenType: "string",
            },
          ],
        },
        {
          sources: ["createdAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.createdAt.$id }],
        },
        {
          sources: ["updatedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.updatedAt.$id }],
        },
        {
          sources: ["closedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.closedAt.$id }],
        },
        {
          sources: ["repositoryId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.has.$id,
              direction: "incoming",
            },
          ],
        },
        {
          sources: ["authorId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.authoredBy.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["assigneeIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasAssignee.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["labelIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasLabel.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["milestoneId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasMilestone.$id,
              direction: "outgoing",
            },
          ],
        },
      ],
    },
  ],
  pullRequest: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.pullRequest.$id,
      rules: [
        {
          sources: ["title"],
          targets: [{ propertyTypeId: hashPropertyTypes.title.$id }],
        },
        {
          sources: ["number"],
          targets: [{ propertyTypeId: hashPropertyTypes.number.$id }],
        },
        {
          sources: ["body"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.url.$id }],
        },
        {
          sources: ["state"],
          targets: [{ propertyTypeId: hashPropertyTypes.status.$id }],
        },
        {
          sources: ["isDraft"],
          targets: [{ propertyTypeId: hashPropertyTypes.draft.$id }],
        },
        {
          sources: ["head.ref"],
          targets: [{ propertyTypeId: hashPropertyTypes.sourceBranch.$id }],
        },
        {
          sources: ["base.ref"],
          targets: [{ propertyTypeId: hashPropertyTypes.targetBranch.$id }],
        },
        {
          sources: ["additions", "deletions"],
          transform: "(additions, deletions) => additions + deletions",
          targets: [{ propertyTypeId: hashPropertyTypes.linesChanged.$id }],
        },
        {
          sources: ["createdAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.createdAt.$id }],
        },
        {
          sources: ["updatedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.updatedAt.$id }],
        },
        {
          sources: ["mergedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.mergedAt.$id }],
        },
        {
          sources: ["closedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.closedAt.$id }],
        },
        {
          sources: ["repositoryId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.has.$id,
              direction: "incoming",
            },
          ],
        },
        {
          sources: ["authorId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.authoredBy.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["assigneeIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasAssignee.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["reviewerIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasReviewer.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["labelIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasLabel.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["milestoneId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.hasMilestone.$id,
              direction: "outgoing",
            },
          ],
        },
        {
          sources: ["closingIssueIds"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.closes.$id,
              direction: "outgoing",
            },
          ],
        },
      ],
    },
  ],
  project: [
    {
      kind: "entity",
      entityTypeId: hashEntityTypes.project.$id,
      rules: [
        {
          sources: ["title"],
          targets: [{ propertyTypeId: hashPropertyTypes.title.$id }],
        },
        {
          sources: ["shortDescription"],
          targets: [{ propertyTypeId: hashPropertyTypes.description.$id }],
        },
        {
          sources: ["url"],
          targets: [{ propertyTypeId: hashPropertyTypes.url.$id }],
        },
        {
          sources: ["createdAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.createdAt.$id }],
        },
        {
          sources: ["updatedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.updatedAt.$id }],
        },
        {
          sources: ["closedAt"],
          targets: [{ propertyTypeId: hashPropertyTypes.closedAt.$id }],
        },
        {
          sources: ["ownerId"],
          targets: [
            {
              linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
              direction: "outgoing",
            },
          ],
        },
      ],
    },
  ],
  projectItem: [
    {
      kind: "link",
      linkEntityTypeId: hashLinkEntityTypes.tracks.$id,
      fromField: "projectId",
      toField: "contentId",
      rules: [
        {
          sources: ["status"],
          targets: [{ propertyTypeId: hashPropertyTypes.status.$id }],
        },
        {
          sources: ["estimate"],
          targets: [
            {
              propertyTypeId: hashPropertyTypes.estimate.$id,
              dataTypeId: {
                field: "estimateUnit",
                byValue: {
                  HOURS: hashDataTypes.hours.$id,
                  DAYS: hashDataTypes.days.$id,
                },
              },
            },
          ],
        },
      ],
    },
  ],
};
