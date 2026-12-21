/**
 * The two models of the fake GitHub integration: the GitHub data an integration
 * reads, and the HASH types that data can be imported into. The mapping
 * between them is in `fixtures.mapping.ts`.
 */
import type { JsonObject } from "type-fest";

/**
 * GitHub model, shaped after the objects in GitHub's GraphQL API. Relations
 * are flattened to node IDs so that the records can be held in flat lists.
 *
 * The model is not faithful to GitHub: some fields are invented or reshaped to
 * give the mapping harder cases, and their comments say what they hold.
 */

/** ISO 8601 timestamp. */
export type GitHubDateTime = string;

export type GitHubUser = {
  id: string;
  login: string;
  name: string | null;
  email: string | null;
  bio: string | null;
  company: string | null;
  location: string | null;
  websiteUrl: string | null;
  avatarUrl: string;
  url: string;
  createdAt: GitHubDateTime;
};

/** An app that acts through an account of its own, such as Dependabot. */
export type GitHubBot = {
  id: string;
  login: string;
  avatarUrl: string;
  url: string;
  createdAt: GitHubDateTime;
};

export type GitHubOrganization = {
  id: string;
  login: string;
  name: string;
  description: string | null;
  email: string | null;
  location: string | null;
  websiteUrl: string | null;
  avatarUrl: string;
  url: string;
  isVerified: boolean;
  memberIds: string[];
  createdAt: GitHubDateTime;
};

/** A row of the lookup table that `GitHubRepository.licenseKey` points into. */
export type GitHubLicense = {
  key: string;
  name: string;
  spdxId: string;
};

export type GitHubRepository = {
  id: string;
  ownerId: string;
  name: string;
  nameWithOwner: string;
  description: string | null;
  url: string;
  homepageUrl: string | null;
  visibility: "PUBLIC" | "PRIVATE" | "INTERNAL";
  isArchived: boolean;
  isFork: boolean;
  defaultBranch: string;
  primaryLanguage: string | null;
  licenseKey: string | null;
  topics: string[];
  /** A number below a thousand, and an abbreviation such as `1.6k` above. */
  stargazerCount: number | string;
  forkCount: number;
  /** Free-form values that an organization sets on its repositories. */
  customProperties: JsonObject;
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
  pushedAt: GitHubDateTime;
};

export type GitHubLabel = {
  id: string;
  repositoryId: string;
  name: string;
  /** Hex code without the leading `#`. */
  color: string;
  description: string | null;
};

export type GitHubMilestone = {
  id: string;
  repositoryId: string;
  number: number;
  title: string;
  description: string | null;
  state: "OPEN" | "CLOSED";
  dueOn: GitHubDateTime | null;
  createdAt: GitHubDateTime;
  closedAt: GitHubDateTime | null;
};

export type GitHubIssue = {
  id: string;
  repositoryId: string;
  /** Issues and pull requests share one number sequence per repository. */
  number: number;
  title: string;
  body: string;
  url: string;
  state: "OPEN" | "CLOSED";
  stateReason: "COMPLETED" | "NOT_PLANNED" | null;
  /** Story points as a number, or a relative size such as `M`. */
  size: number | string | null;
  /** Free text: a rank such as `2`, or a word such as `urgent`. */
  priority: string | null;
  /** A user or a bot. */
  authorId: string;
  assigneeIds: string[];
  labelIds: string[];
  milestoneId: string | null;
  commentCount: number;
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
  closedAt: GitHubDateTime | null;
};

export type GitHubBranch = {
  /** The branch's name. */
  ref: string;
  sha: string;
};

export type GitHubPullRequest = {
  id: string;
  repositoryId: string;
  number: number;
  title: string;
  body: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  /** A user or a bot. */
  authorId: string;
  assigneeIds: string[];
  /** Users whose review was requested. */
  reviewerIds: string[];
  labelIds: string[];
  milestoneId: string | null;
  /** Issues that merging the pull request closes. */
  closingIssueIds: string[];
  /** The branch that holds the changes. */
  head: GitHubBranch;
  /** The branch that the changes are merged into. */
  base: GitHubBranch;
  additions: number;
  deletions: number;
  changedFiles: number;
  commitCount: number;
  commentCount: number;
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
  mergedAt: GitHubDateTime | null;
  closedAt: GitHubDateTime | null;
};

export type GitHubProject = {
  id: string;
  ownerId: string;
  number: number;
  title: string;
  shortDescription: string | null;
  url: string;
  isPublic: boolean;
  isClosed: boolean;
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
  closedAt: GitHubDateTime | null;
};

export type GitHubProjectItemStatus =
  | "Todo"
  | "In Progress"
  | "In Review"
  | "Done";

/**
 * A row of the join table between projects and the issues and pull requests
 * they track. One issue or pull request can be in several projects.
 */
export type GitHubProjectItem = {
  id: string;
  projectId: string;
  contentType: "ISSUE" | "PULL_REQUEST";
  /** The issue or pull request that the item tracks. */
  contentId: string;
  status: GitHubProjectItemStatus;
  estimate: number | null;
  /** The unit that `estimate` is measured in. */
  estimateUnit: "HOURS" | "DAYS";
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
};

export type GitHubFixtures = {
  organization: GitHubOrganization;
  users: GitHubUser[];
  bots: GitHubBot[];
  licenses: GitHubLicense[];
  repositories: GitHubRepository[];
  labels: GitHubLabel[];
  milestones: GitHubMilestone[];
  issues: GitHubIssue[];
  pullRequests: GitHubPullRequest[];
  projects: GitHubProject[];
  projectItems: GitHubProjectItem[];
};

/** Each kind of GitHub record, by name. */
export type GitHubRecordTypes = {
  user: GitHubUser;
  bot: GitHubBot;
  organization: GitHubOrganization;
  license: GitHubLicense;
  repository: GitHubRepository;
  label: GitHubLabel;
  milestone: GitHubMilestone;
  issue: GitHubIssue;
  pullRequest: GitHubPullRequest;
  project: GitHubProject;
  projectItem: GitHubProjectItem;
};

export type GitHubRecordType = keyof GitHubRecordTypes;

/**
 * GitHub schema: what the types above say, as data a UI can read. TypeScript
 * checks that every field of a record has an entry, but not that the entry
 * matches the field's type.
 */

export type SourceFieldSchema = { nullable?: boolean } & (
  | {
      type: "string";
      format?: "date-time" | "email" | "uri";
      enum?: string[];
      /** The kinds of record whose ID the field holds. */
      references?: GitHubRecordType[];
    }
  | { type: "number" }
  | { type: "boolean" }
  | { type: "array"; items: SourceFieldSchema }
  | { type: "object"; fields: Record<string, SourceFieldSchema> }
  /** Any JSON value, of no known shape. */
  | { type: "json" }
  | { type: "union"; anyOf: SourceFieldSchema[] }
);

export type SourceRecordSchema<Source = Record<string, unknown>> = {
  title: string;
  titlePlural: string;
  fields: { [Field in keyof Source]: SourceFieldSchema };
};

export type GitHubSchema = {
  [RecordType in GitHubRecordType]: SourceRecordSchema<
    GitHubRecordTypes[RecordType]
  >;
};

const text: SourceFieldSchema = { type: "string" };
const nullableText: SourceFieldSchema = { type: "string", nullable: true };
const uri: SourceFieldSchema = { type: "string", format: "uri" };
const nullableUri: SourceFieldSchema = { ...uri, nullable: true };
const email: SourceFieldSchema = {
  type: "string",
  format: "email",
  nullable: true,
};
const dateTime: SourceFieldSchema = { type: "string", format: "date-time" };
const nullableDateTime: SourceFieldSchema = { ...dateTime, nullable: true };
const number: SourceFieldSchema = { type: "number" };
const boolean: SourceFieldSchema = { type: "boolean" };

const idOf = (...references: GitHubRecordType[]): SourceFieldSchema => ({
  type: "string",
  references,
});

const branch: SourceFieldSchema = {
  type: "object",
  fields: { ref: text, sha: text },
};

export const githubSchema: GitHubSchema = {
  user: {
    title: "User",
    titlePlural: "Users",
    fields: {
      id: text,
      login: text,
      name: nullableText,
      email,
      bio: nullableText,
      company: nullableText,
      location: nullableText,
      websiteUrl: nullableUri,
      avatarUrl: uri,
      url: uri,
      createdAt: dateTime,
    },
  },
  bot: {
    title: "Bot",
    titlePlural: "Bots",
    fields: {
      id: text,
      login: text,
      avatarUrl: uri,
      url: uri,
      createdAt: dateTime,
    },
  },
  organization: {
    title: "Organization",
    titlePlural: "Organizations",
    fields: {
      id: text,
      login: text,
      name: text,
      description: nullableText,
      email,
      location: nullableText,
      websiteUrl: nullableUri,
      avatarUrl: uri,
      url: uri,
      isVerified: boolean,
      memberIds: { type: "array", items: idOf("user") },
      createdAt: dateTime,
    },
  },
  license: {
    title: "License",
    titlePlural: "Licenses",
    fields: {
      key: text,
      name: text,
      spdxId: text,
    },
  },
  repository: {
    title: "Repository",
    titlePlural: "Repositories",
    fields: {
      id: text,
      ownerId: idOf("organization"),
      name: text,
      nameWithOwner: text,
      description: nullableText,
      url: uri,
      homepageUrl: nullableUri,
      visibility: { type: "string", enum: ["PUBLIC", "PRIVATE", "INTERNAL"] },
      isArchived: boolean,
      isFork: boolean,
      defaultBranch: text,
      primaryLanguage: nullableText,
      licenseKey: { ...idOf("license"), nullable: true },
      topics: { type: "array", items: text },
      stargazerCount: { type: "union", anyOf: [number, text] },
      forkCount: number,
      customProperties: { type: "json" },
      createdAt: dateTime,
      updatedAt: dateTime,
      pushedAt: dateTime,
    },
  },
  label: {
    title: "Label",
    titlePlural: "Labels",
    fields: {
      id: text,
      repositoryId: idOf("repository"),
      name: text,
      color: text,
      description: nullableText,
    },
  },
  milestone: {
    title: "Milestone",
    titlePlural: "Milestones",
    fields: {
      id: text,
      repositoryId: idOf("repository"),
      number,
      title: text,
      description: nullableText,
      state: { type: "string", enum: ["OPEN", "CLOSED"] },
      dueOn: nullableDateTime,
      createdAt: dateTime,
      closedAt: nullableDateTime,
    },
  },
  issue: {
    title: "Issue",
    titlePlural: "Issues",
    fields: {
      id: text,
      repositoryId: idOf("repository"),
      number,
      title: text,
      body: text,
      url: uri,
      state: { type: "string", enum: ["OPEN", "CLOSED"] },
      stateReason: {
        type: "string",
        enum: ["COMPLETED", "NOT_PLANNED"],
        nullable: true,
      },
      size: { type: "union", anyOf: [number, text], nullable: true },
      priority: nullableText,
      authorId: idOf("user", "bot"),
      assigneeIds: { type: "array", items: idOf("user") },
      labelIds: { type: "array", items: idOf("label") },
      milestoneId: { ...idOf("milestone"), nullable: true },
      commentCount: number,
      createdAt: dateTime,
      updatedAt: dateTime,
      closedAt: nullableDateTime,
    },
  },
  pullRequest: {
    title: "Pull request",
    titlePlural: "Pull requests",
    fields: {
      id: text,
      repositoryId: idOf("repository"),
      number,
      title: text,
      body: text,
      url: uri,
      state: { type: "string", enum: ["OPEN", "CLOSED", "MERGED"] },
      isDraft: boolean,
      reviewDecision: {
        type: "string",
        enum: ["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"],
        nullable: true,
      },
      authorId: idOf("user", "bot"),
      assigneeIds: { type: "array", items: idOf("user") },
      reviewerIds: { type: "array", items: idOf("user") },
      labelIds: { type: "array", items: idOf("label") },
      milestoneId: { ...idOf("milestone"), nullable: true },
      closingIssueIds: { type: "array", items: idOf("issue") },
      head: branch,
      base: branch,
      additions: number,
      deletions: number,
      changedFiles: number,
      commitCount: number,
      commentCount: number,
      createdAt: dateTime,
      updatedAt: dateTime,
      mergedAt: nullableDateTime,
      closedAt: nullableDateTime,
    },
  },
  project: {
    title: "Project",
    titlePlural: "Projects",
    fields: {
      id: text,
      ownerId: idOf("organization"),
      number,
      title: text,
      shortDescription: nullableText,
      url: uri,
      isPublic: boolean,
      isClosed: boolean,
      createdAt: dateTime,
      updatedAt: dateTime,
      closedAt: nullableDateTime,
    },
  },
  projectItem: {
    title: "Project item",
    titlePlural: "Project items",
    fields: {
      id: text,
      projectId: idOf("project"),
      contentType: { type: "string", enum: ["ISSUE", "PULL_REQUEST"] },
      contentId: idOf("issue", "pullRequest"),
      status: {
        type: "string",
        enum: ["Todo", "In Progress", "In Review", "Done"],
      },
      estimate: { type: "number", nullable: true },
      estimateUnit: { type: "string", enum: ["HOURS", "DAYS"] },
      createdAt: dateTime,
      updatedAt: dateTime,
    },
  },
};

/**
 * HASH type model: the entity types that GitHub data can be imported into,
 * and the data, property and link types they are built from. The shapes follow
 * HASH's type schemas, flattened so that an entity type lists its properties
 * and links directly and refers to other types by ID.
 *
 * The types listed under "Existing" copy the system types that hash-api's
 * ontology migrations create. The types listed under "New" exist only here.
 */

export type VersionedUrl = `${string}/v/${number}`;

export type HashDataType = {
  $id: VersionedUrl;
  title: string;
  description: string;
  /** The JSON type that values are stored as. */
  type: "boolean" | "number" | "string" | "object";
  format?: "date" | "date-time" | "email" | "uri";
};

export type HashPropertyType = {
  $id: VersionedUrl;
  title: string;
  description: string;
  /** The data types a value can have. Most property types allow one. */
  dataTypeIds: [VersionedUrl, ...VersionedUrl[]];
};

export type HashEntityTypeProperty = {
  propertyTypeId: VersionedUrl;
  required?: boolean;
  /** Whether the property holds a list of values. */
  array?: boolean;
};

export type HashEntityTypeLink = {
  linkEntityTypeId: VersionedUrl;
  destinationEntityTypeIds: VersionedUrl[];
  maxItems?: number;
};

export type HashEntityType = {
  $id: VersionedUrl;
  title: string;
  titlePlural: string;
  description: string;
  /** Path to an icon in hash-frontend's public folder. */
  icon?: string;
  properties: HashEntityTypeProperty[];
  links: HashEntityTypeLink[];
};

export type HashLinkEntityType = {
  $id: VersionedUrl;
  title: string;
  /** The link's title when read from its destination. */
  inverseTitle: string;
  description: string;
  properties: HashEntityTypeProperty[];
};

/** The HASH types that a mapping can refer to, each set keyed by name. */
export type HashTypes = {
  dataTypes: Record<string, HashDataType>;
  propertyTypes: Record<string, HashPropertyType>;
  linkEntityTypes: Record<string, HashLinkEntityType>;
  entityTypes: Record<string, HashEntityType>;
};

export const hashDataTypes = {
  // Existing
  text: {
    $id: "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
    title: "Text",
    description: "An ordered sequence of characters",
    type: "string",
  },
  boolean: {
    $id: "https://blockprotocol.org/@blockprotocol/types/data-type/boolean/v/1",
    title: "Boolean",
    description: "A True or False value",
    type: "boolean",
  },
  object: {
    $id: "https://blockprotocol.org/@blockprotocol/types/data-type/object/v/1",
    title: "Object",
    description: "An opaque, untyped JSON object",
    type: "object",
  },
  integer: {
    $id: "https://hash.ai/@h/types/data-type/integer/v/1",
    title: "Integer",
    description:
      "The number zero (0), a positive natural number (e.g. 1, 2, 3), or the negation of a positive natural number (e.g. -1, -2, -3).",
    type: "number",
  },
  hours: {
    $id: "https://hash.ai/@h/types/data-type/hours/v/2",
    title: "Hours",
    description: "A unit of time equal to 60 minutes.",
    type: "number",
  },
  days: {
    $id: "https://hash.ai/@h/types/data-type/days/v/2",
    title: "Days",
    description: "A unit of time equal to 24 hours.",
    type: "number",
  },
  date: {
    $id: "https://hash.ai/@h/types/data-type/date/v/1",
    title: "Date",
    description:
      "A reference to a particular day represented within a calendar system, formatted according to RFC 3339.",
    type: "string",
    format: "date",
  },
  datetime: {
    $id: "https://hash.ai/@h/types/data-type/datetime/v/1",
    title: "DateTime",
    description:
      "A reference to a particular date and time, formatted according to RFC 3339.",
    type: "string",
    format: "date-time",
  },
  uri: {
    $id: "https://hash.ai/@h/types/data-type/uri/v/1",
    title: "URI",
    description: "A unique identifier for a resource (e.g. a URL, or URN).",
    type: "string",
    format: "uri",
  },
  email: {
    $id: "https://hash.ai/@h/types/data-type/email/v/1",
    title: "Email",
    description:
      "An identifier for an email box to which messages are delivered.",
    type: "string",
    format: "email",
  },
} satisfies Record<string, HashDataType>;

export const hashPropertyTypes = {
  // Existing
  name: {
    $id: "https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1",
    title: "Name",
    description:
      "A word or set of words by which something is known, addressed, or referred to.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  description: {
    $id: "https://blockprotocol.org/@blockprotocol/types/property-type/description/v/1",
    title: "Description",
    description:
      "A piece of text that tells you about something or someone. This can include explaining what they look like, what its purpose is for, what they’re like, etc.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  title: {
    $id: "https://hash.ai/@h/types/property-type/title/v/1",
    title: "Title",
    description: "The title of something.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  shortname: {
    $id: "https://hash.ai/@h/types/property-type/shortname/v/1",
    title: "Shortname",
    description: "A unique identifier for something, in the form of a slug",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  email: {
    $id: "https://hash.ai/@h/types/property-type/email/v/1",
    title: "Email",
    description: "An email address",
    dataTypeIds: [hashDataTypes.email.$id],
  },
  location: {
    $id: "https://hash.ai/@h/types/property-type/location/v/1",
    title: "Location",
    description: "A location for something, expressed as a single string",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  websiteUrl: {
    $id: "https://hash.ai/@h/types/property-type/website-url/v/1",
    title: "Website URL",
    description: "A URL for a website",
    dataTypeIds: [hashDataTypes.uri.$id],
  },
  profileUrl: {
    $id: "https://hash.ai/@h/types/property-type/profile-url/v/1",
    title: "Profile URL",
    description: "A URL to a profile",
    dataTypeIds: [hashDataTypes.uri.$id],
  },
  archived: {
    $id: "https://hash.ai/@h/types/property-type/archived/v/1",
    title: "Archived",
    description: "Whether or not something has been archived.",
    dataTypeIds: [hashDataTypes.boolean.$id],
  },
  status: {
    $id: "https://hash.ai/@h/types/property-type/status/v/1",
    title: "Status",
    description: "The status of something.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  startedAt: {
    $id: "https://hash.ai/@h/types/property-type/started-at/v/1",
    title: "Started At",
    description: "When something started.",
    dataTypeIds: [hashDataTypes.datetime.$id],
  },
  closedAt: {
    $id: "https://hash.ai/@h/types/property-type/closed-at/v/1",
    title: "Closed At",
    description: "When something closed, however it ended.",
    dataTypeIds: [hashDataTypes.datetime.$id],
  },
  customMetadata: {
    $id: "https://hash.ai/@h/types/property-type/custom-metadata/v/1",
    title: "Custom Metadata",
    description: "Additional information about something.",
    dataTypeIds: [hashDataTypes.object.$id],
  },

  // New
  username: {
    $id: "https://hash.ai/@h/types/property-type/username/v/1",
    title: "Username",
    description: "The name that identifies an account on a service.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  avatarUrl: {
    $id: "https://hash.ai/@h/types/property-type/avatar-url/v/1",
    title: "Avatar URL",
    description: "A URL to an image that represents someone or something.",
    dataTypeIds: [hashDataTypes.uri.$id],
  },
  url: {
    $id: "https://hash.ai/@h/types/property-type/url/v/1",
    title: "URL",
    description: "A URL at which something can be found.",
    dataTypeIds: [hashDataTypes.uri.$id],
  },
  number: {
    $id: "https://hash.ai/@h/types/property-type/number/v/1",
    title: "Number",
    description: "The number that identifies something within a sequence.",
    dataTypeIds: [hashDataTypes.integer.$id],
  },
  visibility: {
    $id: "https://hash.ai/@h/types/property-type/visibility/v/1",
    title: "Visibility",
    description: "Who is able to see something.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  programmingLanguage: {
    $id: "https://hash.ai/@h/types/property-type/programming-language/v/1",
    title: "Programming Language",
    description: "A programming language that something is written in.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  license: {
    $id: "https://hash.ai/@h/types/property-type/license/v/1",
    title: "License",
    description: "The license that something is released under.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  topic: {
    $id: "https://hash.ai/@h/types/property-type/topic/v/1",
    title: "Topic",
    description: "A subject that something relates to.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  starCount: {
    $id: "https://hash.ai/@h/types/property-type/star-count/v/1",
    title: "Star Count",
    description: "The number of times something has been starred.",
    dataTypeIds: [hashDataTypes.integer.$id],
  },
  color: {
    $id: "https://hash.ai/@h/types/property-type/color/v/1",
    title: "Color",
    description: "A color, expressed as a hex code.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  dueDate: {
    $id: "https://hash.ai/@h/types/property-type/due-date/v/1",
    title: "Due Date",
    description: "The date by which something is due.",
    dataTypeIds: [hashDataTypes.date.$id],
  },
  storyPoints: {
    $id: "https://hash.ai/@h/types/property-type/story-points/v/1",
    title: "Story Points",
    description: "A measure of the effort that something is expected to take.",
    dataTypeIds: [hashDataTypes.integer.$id],
  },
  size: {
    $id: "https://hash.ai/@h/types/property-type/size/v/1",
    title: "Size",
    description: "How large something is, relative to similar things.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  priority: {
    $id: "https://hash.ai/@h/types/property-type/priority/v/1",
    title: "Priority",
    description: "The rank of something by importance, where 1 is the highest.",
    dataTypeIds: [hashDataTypes.integer.$id],
  },
  priorityLabel: {
    $id: "https://hash.ai/@h/types/property-type/priority-label/v/1",
    title: "Priority Label",
    description: "The importance of something, in words.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  estimate: {
    $id: "https://hash.ai/@h/types/property-type/estimate/v/1",
    title: "Estimate",
    description: "How long something is expected to take.",
    dataTypeIds: [hashDataTypes.hours.$id, hashDataTypes.days.$id],
  },
  draft: {
    $id: "https://hash.ai/@h/types/property-type/draft/v/1",
    title: "Draft",
    description: "Whether or not something is a draft.",
    dataTypeIds: [hashDataTypes.boolean.$id],
  },
  sourceBranch: {
    $id: "https://hash.ai/@h/types/property-type/source-branch/v/1",
    title: "Source Branch",
    description: "The branch that a set of changes comes from.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  targetBranch: {
    $id: "https://hash.ai/@h/types/property-type/target-branch/v/1",
    title: "Target Branch",
    description: "The branch that a set of changes is merged into.",
    dataTypeIds: [hashDataTypes.text.$id],
  },
  linesChanged: {
    $id: "https://hash.ai/@h/types/property-type/lines-changed/v/1",
    title: "Lines Changed",
    description: "The number of lines that something adds or removes.",
    dataTypeIds: [hashDataTypes.integer.$id],
  },
  createdAt: {
    $id: "https://hash.ai/@h/types/property-type/created-at/v/1",
    title: "Created At",
    description: "When something was created.",
    dataTypeIds: [hashDataTypes.datetime.$id],
  },
  updatedAt: {
    $id: "https://hash.ai/@h/types/property-type/updated-at/v/1",
    title: "Updated At",
    description: "When something was last updated.",
    dataTypeIds: [hashDataTypes.datetime.$id],
  },
  mergedAt: {
    $id: "https://hash.ai/@h/types/property-type/merged-at/v/1",
    title: "Merged At",
    description: "When something was merged.",
    dataTypeIds: [hashDataTypes.datetime.$id],
  },
} satisfies Record<string, HashPropertyType>;

export const hashLinkEntityTypes = {
  // Existing
  authoredBy: {
    $id: "https://hash.ai/@h/types/entity-type/authored-by/v/1",
    title: "Authored By",
    inverseTitle: "Author Of",
    description: "What or whom something was authored by.",
    properties: [],
  },
  isMemberOf: {
    $id: "https://hash.ai/@h/types/entity-type/is-member-of/v/1",
    title: "Is Member Of",
    inverseTitle: "Has Member",
    description: "Something that someone or something is a member of.",
    properties: [],
  },
  affiliatedWith: {
    $id: "https://hash.ai/@h/types/entity-type/affiliated-with/v/1",
    title: "Affiliated With",
    inverseTitle: "Affiliated With",
    description: "Something that something is affiliated with.",
    properties: [],
  },
  has: {
    $id: "https://hash.ai/@h/types/entity-type/has/v/1",
    title: "Has",
    inverseTitle: "Belongs To",
    description: "Something that something has",
    properties: [],
  },

  // New
  ownedBy: {
    $id: "https://hash.ai/@h/types/entity-type/owned-by/v/1",
    title: "Owned By",
    inverseTitle: "Owns",
    description: "Who or what something is owned by.",
    properties: [],
  },
  hasAssignee: {
    $id: "https://hash.ai/@h/types/entity-type/has-assignee/v/1",
    title: "Has Assignee",
    inverseTitle: "Assignee Of",
    description: "Who something is assigned to.",
    properties: [],
  },
  hasReviewer: {
    $id: "https://hash.ai/@h/types/entity-type/has-reviewer/v/1",
    title: "Has Reviewer",
    inverseTitle: "Reviewer Of",
    description: "Who something is to be reviewed by.",
    properties: [],
  },
  hasLabel: {
    $id: "https://hash.ai/@h/types/entity-type/has-label/v/1",
    title: "Has Label",
    inverseTitle: "Label For",
    description: "A label something has.",
    properties: [],
  },
  hasMilestone: {
    $id: "https://hash.ai/@h/types/entity-type/has-milestone/v/1",
    title: "Has Milestone",
    inverseTitle: "Milestone For",
    description: "The milestone something is planned for.",
    properties: [],
  },
  closes: {
    $id: "https://hash.ai/@h/types/entity-type/closes/v/1",
    title: "Closes",
    inverseTitle: "Closed By",
    description: "Something that something closes when it is completed.",
    properties: [],
  },
  tracks: {
    $id: "https://hash.ai/@h/types/entity-type/tracks/v/1",
    title: "Tracks",
    inverseTitle: "Tracked By",
    description: "Something whose progress something tracks.",
    properties: [
      { propertyTypeId: hashPropertyTypes.status.$id },
      { propertyTypeId: hashPropertyTypes.estimate.$id },
    ],
  },
} satisfies Record<string, HashLinkEntityType>;

const entityTypeIds = {
  person: "https://hash.ai/@h/types/entity-type/person/v/1",
  institution: "https://hash.ai/@h/types/entity-type/institution/v/1",
  githubAccount: "https://hash.ai/@h/types/entity-type/github-account/v/2",
  repository: "https://hash.ai/@h/types/entity-type/repository/v/1",
  label: "https://hash.ai/@h/types/entity-type/label/v/1",
  milestone: "https://hash.ai/@h/types/entity-type/milestone/v/1",
  issue: "https://hash.ai/@h/types/entity-type/issue/v/1",
  pullRequest: "https://hash.ai/@h/types/entity-type/pull-request/v/1",
  project: "https://hash.ai/@h/types/entity-type/project/v/1",
} satisfies Record<string, VersionedUrl>;

export const hashEntityTypes = {
  // Existing
  person: {
    $id: entityTypeIds.person,
    title: "Person",
    titlePlural: "People",
    description:
      "An individual, typically characterized by self-awareness, reasoning, and the capacity for relationships and culture.",
    icon: "/icons/types/person.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.name.$id, required: true },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.email.$id, array: true },
    ],
    links: [
      {
        linkEntityTypeId: hashLinkEntityTypes.affiliatedWith.$id,
        destinationEntityTypeIds: [entityTypeIds.institution],
      },
    ],
  },
  institution: {
    $id: entityTypeIds.institution,
    title: "Institution",
    titlePlural: "Institutions",
    description:
      "An organization dedicated to a specific purpose, such as education, research, or public service, and structured with formal systems of governance and operation.",
    icon: "/icons/types/building-columns.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.name.$id, required: true },
      { propertyTypeId: hashPropertyTypes.description.$id },
    ],
    links: [],
  },

  // Existing as v/1, which has only Profile URL. v/2 adds the other properties
  // and the links.
  githubAccount: {
    $id: entityTypeIds.githubAccount,
    title: "GitHub Account",
    titlePlural: "GitHub Accounts",
    description: "A GitHub account.",
    icon: "/icons/types/github.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.profileUrl.$id, required: true },
      { propertyTypeId: hashPropertyTypes.username.$id },
      { propertyTypeId: hashPropertyTypes.name.$id },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.email.$id },
      { propertyTypeId: hashPropertyTypes.location.$id },
      { propertyTypeId: hashPropertyTypes.websiteUrl.$id },
      { propertyTypeId: hashPropertyTypes.avatarUrl.$id },
    ],
    links: [
      {
        linkEntityTypeId: hashLinkEntityTypes.isMemberOf.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
        destinationEntityTypeIds: [entityTypeIds.person],
        maxItems: 1,
      },
    ],
  },

  // New
  repository: {
    $id: entityTypeIds.repository,
    title: "Repository",
    titlePlural: "Repositories",
    description:
      "A store of files and the history of the changes made to them.",
    icon: "/icons/types/book.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.name.$id, required: true },
      { propertyTypeId: hashPropertyTypes.shortname.$id },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.url.$id },
      { propertyTypeId: hashPropertyTypes.websiteUrl.$id },
      { propertyTypeId: hashPropertyTypes.visibility.$id },
      { propertyTypeId: hashPropertyTypes.archived.$id },
      { propertyTypeId: hashPropertyTypes.programmingLanguage.$id },
      { propertyTypeId: hashPropertyTypes.license.$id },
      { propertyTypeId: hashPropertyTypes.topic.$id, array: true },
      { propertyTypeId: hashPropertyTypes.starCount.$id },
      { propertyTypeId: hashPropertyTypes.customMetadata.$id },
      { propertyTypeId: hashPropertyTypes.createdAt.$id },
      { propertyTypeId: hashPropertyTypes.updatedAt.$id },
    ],
    links: [
      {
        linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
        maxItems: 1,
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.has.$id,
        destinationEntityTypeIds: [
          entityTypeIds.issue,
          entityTypeIds.pullRequest,
          entityTypeIds.label,
          entityTypeIds.milestone,
        ],
      },
    ],
  },
  label: {
    $id: entityTypeIds.label,
    title: "Label",
    titlePlural: "Labels",
    description: "A tag used to group related things.",
    properties: [
      { propertyTypeId: hashPropertyTypes.name.$id, required: true },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.color.$id },
    ],
    links: [],
  },
  milestone: {
    $id: entityTypeIds.milestone,
    title: "Milestone",
    titlePlural: "Milestones",
    description:
      "A point in a schedule that work is planned to be completed by.",
    icon: "/icons/types/calendar-clock.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.title.$id, required: true },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.status.$id },
      { propertyTypeId: hashPropertyTypes.startedAt.$id },
      { propertyTypeId: hashPropertyTypes.dueDate.$id },
      { propertyTypeId: hashPropertyTypes.createdAt.$id },
      { propertyTypeId: hashPropertyTypes.closedAt.$id },
    ],
    links: [],
  },
  issue: {
    $id: entityTypeIds.issue,
    title: "Issue",
    titlePlural: "Issues",
    description: "A piece of work to be done, or a problem to be solved.",
    icon: "/icons/types/clipboard-list.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.title.$id, required: true },
      { propertyTypeId: hashPropertyTypes.number.$id },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.url.$id },
      { propertyTypeId: hashPropertyTypes.status.$id },
      { propertyTypeId: hashPropertyTypes.storyPoints.$id },
      { propertyTypeId: hashPropertyTypes.size.$id },
      { propertyTypeId: hashPropertyTypes.priority.$id },
      { propertyTypeId: hashPropertyTypes.priorityLabel.$id },
      { propertyTypeId: hashPropertyTypes.createdAt.$id },
      { propertyTypeId: hashPropertyTypes.updatedAt.$id },
      { propertyTypeId: hashPropertyTypes.closedAt.$id },
    ],
    links: [
      {
        linkEntityTypeId: hashLinkEntityTypes.authoredBy.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
        maxItems: 1,
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasAssignee.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasLabel.$id,
        destinationEntityTypeIds: [entityTypeIds.label],
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasMilestone.$id,
        destinationEntityTypeIds: [entityTypeIds.milestone],
        maxItems: 1,
      },
    ],
  },
  pullRequest: {
    $id: entityTypeIds.pullRequest,
    title: "Pull Request",
    titlePlural: "Pull Requests",
    description: "A proposal to merge a set of changes into a repository.",
    icon: "/icons/types/arrows-turn-to-dots.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.title.$id, required: true },
      { propertyTypeId: hashPropertyTypes.number.$id },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.url.$id },
      { propertyTypeId: hashPropertyTypes.status.$id },
      { propertyTypeId: hashPropertyTypes.draft.$id },
      { propertyTypeId: hashPropertyTypes.sourceBranch.$id },
      { propertyTypeId: hashPropertyTypes.targetBranch.$id },
      { propertyTypeId: hashPropertyTypes.linesChanged.$id },
      { propertyTypeId: hashPropertyTypes.createdAt.$id },
      { propertyTypeId: hashPropertyTypes.updatedAt.$id },
      { propertyTypeId: hashPropertyTypes.mergedAt.$id },
      { propertyTypeId: hashPropertyTypes.closedAt.$id },
    ],
    links: [
      {
        linkEntityTypeId: hashLinkEntityTypes.authoredBy.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
        maxItems: 1,
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasAssignee.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasReviewer.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasLabel.$id,
        destinationEntityTypeIds: [entityTypeIds.label],
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.hasMilestone.$id,
        destinationEntityTypeIds: [entityTypeIds.milestone],
        maxItems: 1,
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.closes.$id,
        destinationEntityTypeIds: [entityTypeIds.issue],
      },
    ],
  },
  project: {
    $id: entityTypeIds.project,
    title: "Project",
    titlePlural: "Projects",
    description: "A body of work that is planned and tracked to completion.",
    icon: "/icons/types/objects-column.svg",
    properties: [
      { propertyTypeId: hashPropertyTypes.title.$id, required: true },
      { propertyTypeId: hashPropertyTypes.status.$id, required: true },
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.url.$id },
      { propertyTypeId: hashPropertyTypes.createdAt.$id },
      { propertyTypeId: hashPropertyTypes.updatedAt.$id },
      { propertyTypeId: hashPropertyTypes.closedAt.$id },
    ],
    links: [
      {
        linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
        destinationEntityTypeIds: [entityTypeIds.githubAccount],
        maxItems: 1,
      },
      {
        linkEntityTypeId: hashLinkEntityTypes.tracks.$id,
        destinationEntityTypeIds: [
          entityTypeIds.issue,
          entityTypeIds.pullRequest,
        ],
      },
    ],
  },
} satisfies Record<string, HashEntityType>;

export const hashTypes: HashTypes = {
  dataTypes: hashDataTypes,
  propertyTypes: hashPropertyTypes,
  linkEntityTypes: hashLinkEntityTypes,
  entityTypes: hashEntityTypes,
};
