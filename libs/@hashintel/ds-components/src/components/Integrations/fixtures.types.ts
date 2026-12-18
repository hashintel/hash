/**
 * Types for the fake GitHub integration: the GitHub data an integration reads,
 * and the HASH types that data can be imported into.
 */

/**
 * GitHub model, shaped after the objects in GitHub's GraphQL API. Relations
 * are flattened to node IDs so that the records can be held in flat lists.
 */

/** ISO 8601 timestamp. */
export type GitHubDateTime = string;

export type GitHubUser = {
  id: string;
  login: string;
  /** A bot is an app that acts through an account, such as Dependabot. */
  type: "User" | "Bot";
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
  topics: string[];
  stargazerCount: number;
  forkCount: number;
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
  authorId: string;
  assigneeIds: string[];
  labelIds: string[];
  milestoneId: string | null;
  commentCount: number;
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
  closedAt: GitHubDateTime | null;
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
  authorId: string;
  assigneeIds: string[];
  /** Users whose review was requested. */
  reviewerIds: string[];
  labelIds: string[];
  milestoneId: string | null;
  /** Issues that merging the pull request closes. */
  closingIssueIds: string[];
  headRefName: string;
  baseRefName: string;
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

export type GitHubProjectItem = {
  id: string;
  projectId: string;
  contentType: "ISSUE" | "PULL_REQUEST";
  /** The issue or pull request that the item tracks. */
  contentId: string;
  status: GitHubProjectItemStatus;
  createdAt: GitHubDateTime;
  updatedAt: GitHubDateTime;
};

export type GitHubFixtures = {
  organization: GitHubOrganization;
  users: GitHubUser[];
  repositories: GitHubRepository[];
  labels: GitHubLabel[];
  milestones: GitHubMilestone[];
  issues: GitHubIssue[];
  pullRequests: GitHubPullRequest[];
  projects: GitHubProject[];
  projectItems: GitHubProjectItem[];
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
  type: "boolean" | "number" | "string";
  format?: "date" | "date-time" | "email" | "uri";
};

export type HashPropertyType = {
  $id: VersionedUrl;
  title: string;
  description: string;
  dataTypeId: VersionedUrl;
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
  integer: {
    $id: "https://hash.ai/@h/types/data-type/integer/v/1",
    title: "Integer",
    description:
      "The number zero (0), a positive natural number (e.g. 1, 2, 3), or the negation of a positive natural number (e.g. -1, -2, -3).",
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
    dataTypeId: hashDataTypes.text.$id,
  },
  description: {
    $id: "https://blockprotocol.org/@blockprotocol/types/property-type/description/v/1",
    title: "Description",
    description:
      "A piece of text that tells you about something or someone. This can include explaining what they look like, what its purpose is for, what they’re like, etc.",
    dataTypeId: hashDataTypes.text.$id,
  },
  title: {
    $id: "https://hash.ai/@h/types/property-type/title/v/1",
    title: "Title",
    description: "The title of something.",
    dataTypeId: hashDataTypes.text.$id,
  },
  email: {
    $id: "https://hash.ai/@h/types/property-type/email/v/1",
    title: "Email",
    description: "An email address",
    dataTypeId: hashDataTypes.email.$id,
  },
  location: {
    $id: "https://hash.ai/@h/types/property-type/location/v/1",
    title: "Location",
    description: "A location for something, expressed as a single string",
    dataTypeId: hashDataTypes.text.$id,
  },
  websiteUrl: {
    $id: "https://hash.ai/@h/types/property-type/website-url/v/1",
    title: "Website URL",
    description: "A URL for a website",
    dataTypeId: hashDataTypes.uri.$id,
  },
  profileUrl: {
    $id: "https://hash.ai/@h/types/property-type/profile-url/v/1",
    title: "Profile URL",
    description: "A URL to a profile",
    dataTypeId: hashDataTypes.uri.$id,
  },
  archived: {
    $id: "https://hash.ai/@h/types/property-type/archived/v/1",
    title: "Archived",
    description: "Whether or not something has been archived.",
    dataTypeId: hashDataTypes.boolean.$id,
  },
  status: {
    $id: "https://hash.ai/@h/types/property-type/status/v/1",
    title: "Status",
    description: "The status of something.",
    dataTypeId: hashDataTypes.text.$id,
  },
  closedAt: {
    $id: "https://hash.ai/@h/types/property-type/closed-at/v/1",
    title: "Closed At",
    description: "When something closed, however it ended.",
    dataTypeId: hashDataTypes.datetime.$id,
  },

  // New
  username: {
    $id: "https://hash.ai/@h/types/property-type/username/v/1",
    title: "Username",
    description: "The name that identifies an account on a service.",
    dataTypeId: hashDataTypes.text.$id,
  },
  avatarUrl: {
    $id: "https://hash.ai/@h/types/property-type/avatar-url/v/1",
    title: "Avatar URL",
    description: "A URL to an image that represents someone or something.",
    dataTypeId: hashDataTypes.uri.$id,
  },
  url: {
    $id: "https://hash.ai/@h/types/property-type/url/v/1",
    title: "URL",
    description: "A URL at which something can be found.",
    dataTypeId: hashDataTypes.uri.$id,
  },
  number: {
    $id: "https://hash.ai/@h/types/property-type/number/v/1",
    title: "Number",
    description: "The number that identifies something within a sequence.",
    dataTypeId: hashDataTypes.integer.$id,
  },
  visibility: {
    $id: "https://hash.ai/@h/types/property-type/visibility/v/1",
    title: "Visibility",
    description: "Who is able to see something.",
    dataTypeId: hashDataTypes.text.$id,
  },
  programmingLanguage: {
    $id: "https://hash.ai/@h/types/property-type/programming-language/v/1",
    title: "Programming Language",
    description: "A programming language that something is written in.",
    dataTypeId: hashDataTypes.text.$id,
  },
  topic: {
    $id: "https://hash.ai/@h/types/property-type/topic/v/1",
    title: "Topic",
    description: "A subject that something relates to.",
    dataTypeId: hashDataTypes.text.$id,
  },
  starCount: {
    $id: "https://hash.ai/@h/types/property-type/star-count/v/1",
    title: "Star Count",
    description: "The number of times something has been starred.",
    dataTypeId: hashDataTypes.integer.$id,
  },
  color: {
    $id: "https://hash.ai/@h/types/property-type/color/v/1",
    title: "Color",
    description: "A color, expressed as a hex code.",
    dataTypeId: hashDataTypes.text.$id,
  },
  dueDate: {
    $id: "https://hash.ai/@h/types/property-type/due-date/v/1",
    title: "Due Date",
    description: "The date by which something is due.",
    dataTypeId: hashDataTypes.date.$id,
  },
  draft: {
    $id: "https://hash.ai/@h/types/property-type/draft/v/1",
    title: "Draft",
    description: "Whether or not something is a draft.",
    dataTypeId: hashDataTypes.boolean.$id,
  },
  createdAt: {
    $id: "https://hash.ai/@h/types/property-type/created-at/v/1",
    title: "Created At",
    description: "When something was created.",
    dataTypeId: hashDataTypes.datetime.$id,
  },
  updatedAt: {
    $id: "https://hash.ai/@h/types/property-type/updated-at/v/1",
    title: "Updated At",
    description: "When something was last updated.",
    dataTypeId: hashDataTypes.datetime.$id,
  },
  mergedAt: {
    $id: "https://hash.ai/@h/types/property-type/merged-at/v/1",
    title: "Merged At",
    description: "When something was merged.",
    dataTypeId: hashDataTypes.datetime.$id,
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
    properties: [{ propertyTypeId: hashPropertyTypes.status.$id }],
  },
} satisfies Record<string, HashLinkEntityType>;

const entityTypeIds = {
  githubAccount: "https://hash.ai/@h/types/entity-type/github-account/v/2",
  repository: "https://hash.ai/@h/types/entity-type/repository/v/1",
  label: "https://hash.ai/@h/types/entity-type/label/v/1",
  milestone: "https://hash.ai/@h/types/entity-type/milestone/v/1",
  issue: "https://hash.ai/@h/types/entity-type/issue/v/1",
  pullRequest: "https://hash.ai/@h/types/entity-type/pull-request/v/1",
  project: "https://hash.ai/@h/types/entity-type/project/v/1",
} satisfies Record<string, VersionedUrl>;

export const hashEntityTypes = {
  // Existing as v/1, which has only Profile URL. v/2 adds the other properties
  // and the link.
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
      { propertyTypeId: hashPropertyTypes.description.$id },
      { propertyTypeId: hashPropertyTypes.url.$id },
      { propertyTypeId: hashPropertyTypes.websiteUrl.$id },
      { propertyTypeId: hashPropertyTypes.visibility.$id },
      { propertyTypeId: hashPropertyTypes.archived.$id },
      { propertyTypeId: hashPropertyTypes.programmingLanguage.$id },
      { propertyTypeId: hashPropertyTypes.topic.$id, array: true },
      { propertyTypeId: hashPropertyTypes.starCount.$id },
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

/**
 * Mapping model: how each kind of GitHub record becomes HASH entities and
 * links. A field that no mapping names is not imported.
 */

/** Each kind of GitHub record, by name. */
export type GitHubRecordTypes = {
  user: GitHubUser;
  organization: GitHubOrganization;
  repository: GitHubRepository;
  label: GitHubLabel;
  milestone: GitHubMilestone;
  issue: GitHubIssue;
  pullRequest: GitHubPullRequest;
  project: GitHubProject;
  projectItem: GitHubProjectItem;
};

export type PropertyMapping<Source> = {
  sourceField: keyof Source & string;
  propertyTypeId: VersionedUrl;
  /** How the value is converted. Without one, the value is copied as it is. */
  transform?: "dateTimeToDate";
};

export type LinkMapping<Source> = {
  /** The field that holds the ID, or IDs, of the records to link with. */
  sourceField: keyof Source & string;
  linkEntityTypeId: VersionedUrl;
  /**
   * An outgoing link runs from the record's entity to the entity of the record
   * that `sourceField` names. An incoming link runs the other way.
   */
  direction: "outgoing" | "incoming";
};

/** Each record becomes an entity. */
export type EntityMapping<Source> = {
  kind: "entity";
  entityTypeId: VersionedUrl;
  properties: PropertyMapping<Source>[];
  links: LinkMapping<Source>[];
};

/** Each record becomes a link between the entities of two other records. */
export type LinkEntityMapping<Source> = {
  kind: "link";
  linkEntityTypeId: VersionedUrl;
  /** The fields that hold the IDs of the records the link runs from and to. */
  fromField: keyof Source & string;
  toField: keyof Source & string;
  properties: PropertyMapping<Source>[];
};

export type RecordMapping<Source> =
  | EntityMapping<Source>
  | LinkEntityMapping<Source>;

export type GitHubMapping = {
  [RecordType in keyof GitHubRecordTypes]: RecordMapping<
    GitHubRecordTypes[RecordType]
  >;
};

export const githubMapping: GitHubMapping = {
  user: {
    kind: "entity",
    entityTypeId: hashEntityTypes.githubAccount.$id,
    properties: [
      { sourceField: "url", propertyTypeId: hashPropertyTypes.profileUrl.$id },
      { sourceField: "login", propertyTypeId: hashPropertyTypes.username.$id },
      { sourceField: "name", propertyTypeId: hashPropertyTypes.name.$id },
      { sourceField: "bio", propertyTypeId: hashPropertyTypes.description.$id },
      { sourceField: "email", propertyTypeId: hashPropertyTypes.email.$id },
      {
        sourceField: "location",
        propertyTypeId: hashPropertyTypes.location.$id,
      },
      {
        sourceField: "websiteUrl",
        propertyTypeId: hashPropertyTypes.websiteUrl.$id,
      },
      {
        sourceField: "avatarUrl",
        propertyTypeId: hashPropertyTypes.avatarUrl.$id,
      },
    ],
    links: [],
  },
  organization: {
    kind: "entity",
    entityTypeId: hashEntityTypes.githubAccount.$id,
    properties: [
      { sourceField: "url", propertyTypeId: hashPropertyTypes.profileUrl.$id },
      { sourceField: "login", propertyTypeId: hashPropertyTypes.username.$id },
      { sourceField: "name", propertyTypeId: hashPropertyTypes.name.$id },
      {
        sourceField: "description",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "email", propertyTypeId: hashPropertyTypes.email.$id },
      {
        sourceField: "location",
        propertyTypeId: hashPropertyTypes.location.$id,
      },
      {
        sourceField: "websiteUrl",
        propertyTypeId: hashPropertyTypes.websiteUrl.$id,
      },
      {
        sourceField: "avatarUrl",
        propertyTypeId: hashPropertyTypes.avatarUrl.$id,
      },
    ],
    links: [
      {
        sourceField: "memberIds",
        linkEntityTypeId: hashLinkEntityTypes.isMemberOf.$id,
        direction: "incoming",
      },
    ],
  },
  repository: {
    kind: "entity",
    entityTypeId: hashEntityTypes.repository.$id,
    properties: [
      { sourceField: "name", propertyTypeId: hashPropertyTypes.name.$id },
      {
        sourceField: "description",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "url", propertyTypeId: hashPropertyTypes.url.$id },
      {
        sourceField: "homepageUrl",
        propertyTypeId: hashPropertyTypes.websiteUrl.$id,
      },
      {
        sourceField: "visibility",
        propertyTypeId: hashPropertyTypes.visibility.$id,
      },
      {
        sourceField: "isArchived",
        propertyTypeId: hashPropertyTypes.archived.$id,
      },
      {
        sourceField: "primaryLanguage",
        propertyTypeId: hashPropertyTypes.programmingLanguage.$id,
      },
      { sourceField: "topics", propertyTypeId: hashPropertyTypes.topic.$id },
      {
        sourceField: "stargazerCount",
        propertyTypeId: hashPropertyTypes.starCount.$id,
      },
      {
        sourceField: "createdAt",
        propertyTypeId: hashPropertyTypes.createdAt.$id,
      },
      {
        sourceField: "updatedAt",
        propertyTypeId: hashPropertyTypes.updatedAt.$id,
      },
    ],
    links: [
      {
        sourceField: "ownerId",
        linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
        direction: "outgoing",
      },
    ],
  },
  label: {
    kind: "entity",
    entityTypeId: hashEntityTypes.label.$id,
    properties: [
      { sourceField: "name", propertyTypeId: hashPropertyTypes.name.$id },
      {
        sourceField: "description",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "color", propertyTypeId: hashPropertyTypes.color.$id },
    ],
    links: [
      {
        sourceField: "repositoryId",
        linkEntityTypeId: hashLinkEntityTypes.has.$id,
        direction: "incoming",
      },
    ],
  },
  milestone: {
    kind: "entity",
    entityTypeId: hashEntityTypes.milestone.$id,
    properties: [
      { sourceField: "title", propertyTypeId: hashPropertyTypes.title.$id },
      {
        sourceField: "description",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "state", propertyTypeId: hashPropertyTypes.status.$id },
      {
        sourceField: "dueOn",
        propertyTypeId: hashPropertyTypes.dueDate.$id,
        transform: "dateTimeToDate",
      },
      {
        sourceField: "createdAt",
        propertyTypeId: hashPropertyTypes.createdAt.$id,
      },
      {
        sourceField: "closedAt",
        propertyTypeId: hashPropertyTypes.closedAt.$id,
      },
    ],
    links: [
      {
        sourceField: "repositoryId",
        linkEntityTypeId: hashLinkEntityTypes.has.$id,
        direction: "incoming",
      },
    ],
  },
  issue: {
    kind: "entity",
    entityTypeId: hashEntityTypes.issue.$id,
    properties: [
      { sourceField: "title", propertyTypeId: hashPropertyTypes.title.$id },
      { sourceField: "number", propertyTypeId: hashPropertyTypes.number.$id },
      {
        sourceField: "body",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "url", propertyTypeId: hashPropertyTypes.url.$id },
      { sourceField: "state", propertyTypeId: hashPropertyTypes.status.$id },
      {
        sourceField: "createdAt",
        propertyTypeId: hashPropertyTypes.createdAt.$id,
      },
      {
        sourceField: "updatedAt",
        propertyTypeId: hashPropertyTypes.updatedAt.$id,
      },
      {
        sourceField: "closedAt",
        propertyTypeId: hashPropertyTypes.closedAt.$id,
      },
    ],
    links: [
      {
        sourceField: "repositoryId",
        linkEntityTypeId: hashLinkEntityTypes.has.$id,
        direction: "incoming",
      },
      {
        sourceField: "authorId",
        linkEntityTypeId: hashLinkEntityTypes.authoredBy.$id,
        direction: "outgoing",
      },
      {
        sourceField: "assigneeIds",
        linkEntityTypeId: hashLinkEntityTypes.hasAssignee.$id,
        direction: "outgoing",
      },
      {
        sourceField: "labelIds",
        linkEntityTypeId: hashLinkEntityTypes.hasLabel.$id,
        direction: "outgoing",
      },
      {
        sourceField: "milestoneId",
        linkEntityTypeId: hashLinkEntityTypes.hasMilestone.$id,
        direction: "outgoing",
      },
    ],
  },
  pullRequest: {
    kind: "entity",
    entityTypeId: hashEntityTypes.pullRequest.$id,
    properties: [
      { sourceField: "title", propertyTypeId: hashPropertyTypes.title.$id },
      { sourceField: "number", propertyTypeId: hashPropertyTypes.number.$id },
      {
        sourceField: "body",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "url", propertyTypeId: hashPropertyTypes.url.$id },
      { sourceField: "state", propertyTypeId: hashPropertyTypes.status.$id },
      { sourceField: "isDraft", propertyTypeId: hashPropertyTypes.draft.$id },
      {
        sourceField: "createdAt",
        propertyTypeId: hashPropertyTypes.createdAt.$id,
      },
      {
        sourceField: "updatedAt",
        propertyTypeId: hashPropertyTypes.updatedAt.$id,
      },
      {
        sourceField: "mergedAt",
        propertyTypeId: hashPropertyTypes.mergedAt.$id,
      },
      {
        sourceField: "closedAt",
        propertyTypeId: hashPropertyTypes.closedAt.$id,
      },
    ],
    links: [
      {
        sourceField: "repositoryId",
        linkEntityTypeId: hashLinkEntityTypes.has.$id,
        direction: "incoming",
      },
      {
        sourceField: "authorId",
        linkEntityTypeId: hashLinkEntityTypes.authoredBy.$id,
        direction: "outgoing",
      },
      {
        sourceField: "assigneeIds",
        linkEntityTypeId: hashLinkEntityTypes.hasAssignee.$id,
        direction: "outgoing",
      },
      {
        sourceField: "reviewerIds",
        linkEntityTypeId: hashLinkEntityTypes.hasReviewer.$id,
        direction: "outgoing",
      },
      {
        sourceField: "labelIds",
        linkEntityTypeId: hashLinkEntityTypes.hasLabel.$id,
        direction: "outgoing",
      },
      {
        sourceField: "milestoneId",
        linkEntityTypeId: hashLinkEntityTypes.hasMilestone.$id,
        direction: "outgoing",
      },
      {
        sourceField: "closingIssueIds",
        linkEntityTypeId: hashLinkEntityTypes.closes.$id,
        direction: "outgoing",
      },
    ],
  },
  project: {
    kind: "entity",
    entityTypeId: hashEntityTypes.project.$id,
    properties: [
      { sourceField: "title", propertyTypeId: hashPropertyTypes.title.$id },
      {
        sourceField: "shortDescription",
        propertyTypeId: hashPropertyTypes.description.$id,
      },
      { sourceField: "url", propertyTypeId: hashPropertyTypes.url.$id },
      {
        sourceField: "createdAt",
        propertyTypeId: hashPropertyTypes.createdAt.$id,
      },
      {
        sourceField: "updatedAt",
        propertyTypeId: hashPropertyTypes.updatedAt.$id,
      },
      {
        sourceField: "closedAt",
        propertyTypeId: hashPropertyTypes.closedAt.$id,
      },
    ],
    links: [
      {
        sourceField: "ownerId",
        linkEntityTypeId: hashLinkEntityTypes.ownedBy.$id,
        direction: "outgoing",
      },
    ],
  },
  projectItem: {
    kind: "link",
    linkEntityTypeId: hashLinkEntityTypes.tracks.$id,
    fromField: "projectId",
    toField: "contentId",
    properties: [
      { sourceField: "status", propertyTypeId: hashPropertyTypes.status.$id },
    ],
  },
};
