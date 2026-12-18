/**
 * Sample data for the fake GitHub integration: one organization, its members,
 * and their repositories, issues, pull requests and projects. The counts keep
 * the proportions of a real organization, and a seed always gives the same
 * data.
 */
import { faker } from "@faker-js/faker/locale/en";

import type {
  GitHubFixtures,
  GitHubIssue,
  GitHubLabel,
  GitHubMilestone,
  GitHubOrganization,
  GitHubProject,
  GitHubProjectItem,
  GitHubProjectItemStatus,
  GitHubPullRequest,
  GitHubRepository,
  GitHubUser,
} from "./fixtures.types";

const counts = {
  members: 4,
  repositories: 3,
  milestones: 2,
  issues: 8,
  pullRequests: 6,
  projects: 2,
  projectItems: 8,
};

// Labels belong to a repository: four for the first, two for the second.
const labelsPerRepository = [4, 2];

const defaultLabels = [
  { name: "bug", color: "d73a4a", description: "Something isn't working" },
  {
    name: "documentation",
    color: "0075ca",
    description: "Improvements or additions to documentation",
  },
  {
    name: "enhancement",
    color: "a2eeef",
    description: "New feature or request",
  },
  {
    name: "good first issue",
    color: "7057ff",
    description: "Good for newcomers",
  },
  {
    name: "question",
    color: "d876e3",
    description: "Further information is requested",
  },
  {
    name: "dependencies",
    color: "0366d6",
    description: "Pull requests that update a dependency file",
  },
];

const languages = ["TypeScript", "Rust", "Python", "Go"];
const topics = [
  "api",
  "cli",
  "design-system",
  "graph",
  "infrastructure",
  "sdk",
];
const packageNames = ["eslint", "react", "typescript", "vite", "zod"];
const issueTitlePatterns = [
  "Cannot {{hacker.verb}} the {{hacker.adjective}} {{hacker.noun}}",
  "Add support for the {{hacker.adjective}} {{hacker.noun}}",
  "{{hacker.ingverb}} the {{hacker.noun}} fails with the {{hacker.adjective}} {{hacker.noun}}",
  "Document how to {{hacker.verb}} the {{hacker.noun}}",
];

const referenceDate = new Date("2026-12-01T12:00:00.000Z");
const dayInMs = 24 * 60 * 60 * 1000;

const daysFromReference = (days: number) =>
  new Date(referenceDate.getTime() + days * dayInMs);

// Every issue and pull request is created after this date.
const activityStart = daysFromReference(-150);

const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

const nodeId = (prefix: string) => `${prefix}_${faker.string.alphanumeric(12)}`;

const dateBetween = (from: Date | string, to: Date | string) =>
  faker.date.between({ from, to }).toISOString();

const maybe = <Value>(create: () => Value, probability: number) =>
  faker.helpers.maybe(create, { probability }) ?? null;

const idsOf = (records: { id: string }[]) => records.map((record) => record.id);

// Earlier values are picked more often, as activity is never spread evenly.
const pickWeighted = <Value>(values: Value[]) =>
  faker.helpers.weightedArrayElement(
    values.map((value, index) => ({ weight: values.length - index, value })),
  );

const createOrganization = (): GitHubOrganization => {
  const name = faker.company.name();
  const login = slugify(name);

  return {
    id: nodeId("O"),
    login,
    name,
    description: faker.company.catchPhrase(),
    email: `hello@${login}.example`,
    location: faker.location.city(),
    websiteUrl: `https://${login}.example`,
    avatarUrl: faker.image.dataUri({
      width: 128,
      height: 128,
      type: "svg-base64",
    }),
    url: `https://github.com/${login}`,
    isVerified: true,
    memberIds: [],
    createdAt: dateBetween(daysFromReference(-3000), daysFromReference(-1500)),
  };
};

const createMember = (organization: GitHubOrganization): GitHubUser => {
  const sex = faker.person.sexType();
  const firstName = faker.person.firstName(sex);
  const lastName = faker.person.lastName();
  const login = slugify(faker.internet.username({ firstName, lastName }));

  return {
    id: nodeId("U"),
    login,
    type: "User",
    name: maybe(() => `${firstName} ${lastName}`, 0.85),
    email: maybe(
      () => faker.internet.exampleEmail({ firstName, lastName }).toLowerCase(),
      0.6,
    ),
    bio: maybe(() => faker.person.bio(), 0.7),
    company: maybe(() => `@${organization.login}`, 0.7),
    location: maybe(() => faker.location.city(), 0.7),
    websiteUrl: maybe(() => `https://${login}.example`, 0.4),
    avatarUrl: faker.image.personPortrait({ sex, size: 128 }),
    url: `https://github.com/${login}`,
    createdAt: dateBetween(daysFromReference(-3000), daysFromReference(-400)),
  };
};

const createBot = (): GitHubUser => ({
  id: nodeId("BOT"),
  login: "dependabot",
  type: "Bot",
  name: null,
  email: null,
  bio: null,
  company: null,
  location: null,
  websiteUrl: null,
  avatarUrl: "https://avatars.githubusercontent.com/in/29110?v=4",
  url: "https://github.com/apps/dependabot",
  createdAt: dateBetween(daysFromReference(-3000), daysFromReference(-2000)),
});

const createRepository = (
  organization: GitHubOrganization,
  name: string,
): GitHubRepository => {
  const visibility = faker.helpers.weightedArrayElement([
    { weight: 3, value: "PUBLIC" },
    { weight: 2, value: "PRIVATE" },
    { weight: 1, value: "INTERNAL" },
  ]);
  const isPublic = visibility === "PUBLIC";
  const updatedAt = dateBetween(activityStart, referenceDate);

  return {
    id: nodeId("R"),
    ownerId: organization.id,
    name,
    nameWithOwner: `${organization.login}/${name}`,
    description: maybe(() => faker.company.catchPhrase(), 0.8),
    url: `https://github.com/${organization.login}/${name}`,
    homepageUrl: maybe(
      () => `https://${name}.${organization.login}.example`,
      0.4,
    ),
    visibility,
    isArchived: false,
    isFork: false,
    defaultBranch: "main",
    primaryLanguage: maybe(() => faker.helpers.arrayElement(languages), 0.9),
    topics: faker.helpers.arrayElements(topics, { min: 0, max: 3 }),
    stargazerCount: isPublic ? faker.number.int({ max: 2500 }) : 0,
    forkCount: isPublic ? faker.number.int({ max: 200 }) : 0,
    createdAt: dateBetween(organization.createdAt, activityStart),
    updatedAt,
    pushedAt: dateBetween(activityStart, updatedAt),
  };
};

const createLabels = (repositories: GitHubRepository[]): GitHubLabel[] =>
  repositories.flatMap((repository, index) =>
    faker.helpers
      .arrayElements(defaultLabels, labelsPerRepository[index] ?? 0)
      .map((label) => ({
        id: nodeId("LA"),
        repositoryId: repository.id,
        ...label,
      })),
  );

/**
 * Creates the milestones of one repository as consecutive versions, of which
 * only the latest is still open.
 */
const createMilestones = (repository: GitHubRepository): GitHubMilestone[] => {
  const major = faker.number.int({ min: 1, max: 4 });
  const firstMinor = faker.number.int({ max: 12 });

  return faker.helpers.multiple(
    (_, index): GitHubMilestone => {
      const isClosed = index < counts.milestones - 1;
      const closedAt = isClosed
        ? dateBetween(daysFromReference(-45), daysFromReference(-5))
        : null;

      return {
        id: nodeId("MI"),
        repositoryId: repository.id,
        number: index + 1,
        title: `v${major}.${firstMinor + index}.0`,
        description: maybe(() => faker.lorem.sentence(), 0.6),
        state: isClosed ? "CLOSED" : "OPEN",
        dueOn:
          closedAt ??
          maybe(
            () => dateBetween(daysFromReference(10), daysFromReference(90)),
            0.8,
          ),
        createdAt: dateBetween(activityStart, daysFromReference(-60)),
        closedAt,
      };
    },
    { count: counts.milestones },
  );
};

const createDependencyBump = () => {
  const packageName = faker.helpers.arrayElement(packageNames);
  const major = faker.number.int({ max: 8 });
  const minor = faker.number.int({ max: 20 });
  const version = `${major}.${minor + 1}.0`;

  return {
    title: `Bump ${packageName} from ${major}.${minor}.0 to ${version}`,
    headRefName: `dependabot/npm_and_yarn/${packageName}-${version}`,
  };
};

const pickReviewDecision = (
  state: GitHubPullRequest["state"],
  isDraft: boolean,
): GitHubPullRequest["reviewDecision"] => {
  if (state === "MERGED") {
    return "APPROVED";
  }

  if (state === "CLOSED" || isDraft) {
    return null;
  }

  return faker.helpers.arrayElement([
    "REVIEW_REQUIRED",
    "CHANGES_REQUESTED",
    "APPROVED",
  ]);
};

/**
 * Creates issues and pull requests in the order they were opened, so that
 * each repository numbers them in one sequence and a pull request can only
 * close an issue that was opened before it.
 */
const createIssuesAndPullRequests = ({
  repositories,
  labels,
  milestones,
  members,
  bot,
}: {
  repositories: GitHubRepository[];
  labels: GitHubLabel[];
  milestones: GitHubMilestone[];
  members: GitHubUser[];
  bot: GitHubUser;
}) => {
  const issues: GitHubIssue[] = [];
  const pullRequests: GitHubPullRequest[] = [];

  const nextNumbers = new Map(
    repositories.map((repository) => [
      repository.id,
      faker.number.int({ min: 40, max: 900 }),
    ]),
  );

  const kinds = faker.helpers.shuffle([
    ...Array.from({ length: counts.issues }, () => "issue" as const),
    ...Array.from(
      { length: counts.pullRequests },
      () => "pullRequest" as const,
    ),
  ]);

  // One slot of the period per record keeps the creation dates in order.
  const slotMs =
    (referenceDate.getTime() - activityStart.getTime()) / kinds.length;

  for (const [index, kind] of kinds.entries()) {
    const createdAt = new Date(
      activityStart.getTime() + (index + faker.number.float()) * slotMs,
    ).toISOString();

    const repository = pickWeighted(repositories);
    const number = nextNumbers.get(repository.id) ?? 1;
    nextNumbers.set(
      repository.id,
      number + faker.number.int({ min: 1, max: 12 }),
    );

    const repositoryLabels = labels.filter(
      (label) => label.repositoryId === repository.id,
    );
    const repositoryMilestones = milestones.filter(
      (milestone) => milestone.repositoryId === repository.id,
    );

    const shared = {
      repositoryId: repository.id,
      number,
      body:
        maybe(() => faker.lorem.paragraphs({ min: 1, max: 3 }, "\n\n"), 0.8) ??
        "",
      assigneeIds: idsOf(
        faker.helpers.arrayElements(members, { min: 0, max: 2 }),
      ),
      labelIds: idsOf(
        faker.helpers.arrayElements(repositoryLabels, { min: 0, max: 2 }),
      ),
      milestoneId:
        faker.helpers.arrayElements(repositoryMilestones, { min: 0, max: 1 })[0]
          ?.id ?? null,
      commentCount: faker.number.int({ max: 12 }),
      createdAt,
    };

    if (kind === "issue") {
      const isClosed = faker.datatype.boolean({ probability: 0.3 });
      const closedAt = isClosed ? dateBetween(createdAt, referenceDate) : null;

      issues.push({
        ...shared,
        id: nodeId("I"),
        title: capitalize(faker.helpers.fake(issueTitlePatterns)),
        url: `${repository.url}/issues/${number}`,
        state: isClosed ? "CLOSED" : "OPEN",
        stateReason: isClosed
          ? faker.helpers.weightedArrayElement([
              { weight: 3, value: "COMPLETED" },
              { weight: 1, value: "NOT_PLANNED" },
            ])
          : null,
        authorId: faker.helpers.arrayElement(members).id,
        updatedAt: closedAt ?? dateBetween(createdAt, referenceDate),
        closedAt,
      });

      continue;
    }

    const author = faker.helpers.weightedArrayElement([
      ...members.map((member) => ({ weight: 3, value: member })),
      { weight: 2, value: bot },
    ]);
    const isBot = author.type === "Bot";

    const state = faker.helpers.weightedArrayElement([
      { weight: 4, value: "MERGED" },
      { weight: 3, value: "OPEN" },
      { weight: 1, value: "CLOSED" },
    ]);
    const isDraft =
      state === "OPEN" && faker.datatype.boolean({ probability: 0.3 });
    const closedAt =
      state === "OPEN" ? null : dateBetween(createdAt, referenceDate);

    const closableIssues = issues.filter(
      (issue) =>
        issue.repositoryId === repository.id &&
        issue.state === "OPEN" &&
        pullRequests.every(
          (pullRequest) => !pullRequest.closingIssueIds.includes(issue.id),
        ),
    );
    const closingIssue =
      !isBot &&
      state !== "CLOSED" &&
      faker.datatype.boolean({ probability: 0.7 })
        ? faker.helpers.arrayElements(closableIssues, 1)[0]
        : undefined;

    if (closingIssue && closedAt && state === "MERGED") {
      closingIssue.state = "CLOSED";
      closingIssue.stateReason = "COMPLETED";
      closingIssue.closedAt = closedAt;
      closingIssue.updatedAt = closedAt;
    }

    pullRequests.push({
      ...shared,
      ...(isBot
        ? createDependencyBump()
        : {
            title: capitalize(faker.git.commitMessage()),
            headRefName: faker.git.branch(),
          }),
      id: nodeId("PR"),
      url: `${repository.url}/pull/${number}`,
      state,
      isDraft,
      reviewDecision: pickReviewDecision(state, isDraft),
      authorId: author.id,
      reviewerIds: idsOf(
        faker.helpers.arrayElements(
          members.filter((member) => member.id !== author.id),
          { min: isDraft ? 0 : 1, max: 2 },
        ),
      ),
      labelIds: isBot
        ? idsOf(
            repositoryLabels.filter((label) => label.name === "dependencies"),
          )
        : shared.labelIds,
      closingIssueIds: closingIssue ? [closingIssue.id] : [],
      baseRefName: repository.defaultBranch,
      additions: faker.number.int({ min: 1, max: 600 }),
      deletions: faker.number.int({ max: 300 }),
      changedFiles: faker.number.int({ min: 1, max: 24 }),
      commitCount: faker.number.int({ min: 1, max: 12 }),
      updatedAt: closedAt ?? dateBetween(createdAt, referenceDate),
      mergedAt: state === "MERGED" ? closedAt : null,
      closedAt,
    });
  }

  return { issues, pullRequests };
};

const createProject = (
  organization: GitHubOrganization,
  number: number,
): GitHubProject => ({
  id: nodeId("PVT"),
  ownerId: organization.id,
  number,
  title: `${capitalize(faker.hacker.adjective())} ${faker.hacker.noun()} roadmap`,
  shortDescription: maybe(() => faker.company.catchPhrase(), 0.7),
  url: `https://github.com/orgs/${organization.login}/projects/${number}`,
  isPublic: faker.datatype.boolean(),
  isClosed: false,
  createdAt: dateBetween(daysFromReference(-400), activityStart),
  updatedAt: dateBetween(daysFromReference(-10), referenceDate),
  closedAt: null,
});

const pickStatus = (
  content: GitHubIssue | GitHubPullRequest,
): GitHubProjectItemStatus => {
  if (content.state !== "OPEN") {
    return "Done";
  }

  if ("isDraft" in content) {
    return content.isDraft ? "In Progress" : "In Review";
  }

  return content.assigneeIds.length > 0 ? "In Progress" : "Todo";
};

const createProjectItem = (
  project: GitHubProject,
  content: GitHubIssue | GitHubPullRequest,
): GitHubProjectItem => ({
  id: nodeId("PVTI"),
  projectId: project.id,
  contentType: "isDraft" in content ? "PULL_REQUEST" : "ISSUE",
  contentId: content.id,
  status: pickStatus(content),
  createdAt: dateBetween(content.createdAt, content.updatedAt),
  updatedAt: content.updatedAt,
});

// With this seed, every state of an issue, pull request and project item
// appears in the data at least once.
const defaultSeed = 422;

export const createGitHubFixtures = (seed = defaultSeed): GitHubFixtures => {
  faker.seed(seed);

  const organization = createOrganization();
  const members = faker.helpers.multiple(() => createMember(organization), {
    count: counts.members,
  });
  const bot = createBot();

  const repositories = faker.helpers
    .uniqueArray(
      () => slugify(`${faker.hacker.adjective()} ${faker.hacker.noun()}`),
      counts.repositories,
    )
    .map((name) => createRepository(organization, name));
  const labels = createLabels(repositories);
  const milestones = createMilestones(pickWeighted(repositories));

  const { issues, pullRequests } = createIssuesAndPullRequests({
    repositories,
    labels,
    milestones,
    members,
    bot,
  });

  const projects = faker.helpers.multiple(
    (_, index) => createProject(organization, index + 1),
    { count: counts.projects },
  );
  const projectItems = faker.helpers
    .arrayElements([...issues, ...pullRequests], counts.projectItems)
    .map((content) => createProjectItem(pickWeighted(projects), content));

  return {
    organization: { ...organization, memberIds: idsOf(members) },
    users: [...members, bot],
    repositories,
    labels,
    milestones,
    issues,
    pullRequests,
    projects,
    projectItems,
  };
};

export const githubFixtures = createGitHubFixtures();
