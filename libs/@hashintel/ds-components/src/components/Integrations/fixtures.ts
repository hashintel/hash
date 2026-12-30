/**
 * Sample data for the fake GitHub integration: one organization, its members,
 * and their repositories, issues, pull requests and projects. The counts keep
 * the proportions of a real organization, and a seed always gives the same
 * data.
 */
import { faker } from "@faker-js/faker/locale/en";

import type {
  GitHubBot,
  GitHubFixtures,
  GitHubIssue,
  GitHubLabel,
  GitHubLicense,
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

const licenses: GitHubLicense[] = [
  { key: "mit", name: "MIT License", spdxId: "MIT" },
  { key: "apache-2.0", name: "Apache License 2.0", spdxId: "Apache-2.0" },
  {
    key: "gpl-3.0",
    name: "GNU General Public License v3.0",
    spdxId: "GPL-3.0",
  },
  { key: "mpl-2.0", name: "Mozilla Public License 2.0", spdxId: "MPL-2.0" },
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
const teams = ["design", "growth", "platform"];
const packageNames = ["eslint", "react", "typescript", "vite", "zod"];
const issueTitlePatterns = [
  "Cannot {{hacker.verb}} the {{hacker.adjective}} {{hacker.noun}}",
  "Add support for the {{hacker.adjective}} {{hacker.noun}}",
  "{{hacker.ingverb}} the {{hacker.noun}} fails with the {{hacker.adjective}} {{hacker.noun}}",
  "Document how to {{hacker.verb}} the {{hacker.noun}}",
];

/**
 * The variants below are dealt out in turn rather than picked at random, so
 * that a sample this small is certain to hold each of them.
 */

const memberVariants = [
  { hasName: true, hasEmail: true },
  { hasName: true, hasEmail: false },
  { hasName: false, hasEmail: true },
  { hasName: true, hasEmail: true },
];

const issueVariants: Pick<GitHubIssue, "stateReason" | "size" | "priority">[] =
  [
    { stateReason: null, size: 3, priority: "2" },
    { stateReason: null, size: "M", priority: "urgent" },
    { stateReason: "COMPLETED", size: 5, priority: null },
    { stateReason: null, size: null, priority: "1" },
    { stateReason: null, size: "S", priority: "low" },
    { stateReason: "NOT_PLANNED", size: 8, priority: null },
    { stateReason: null, size: "L", priority: "3" },
    { stateReason: null, size: null, priority: "urgent" },
  ];

const pullRequestVariants: (Pick<GitHubPullRequest, "state" | "isDraft"> & {
  isByBot: boolean;
})[] = [
  { state: "MERGED", isDraft: false, isByBot: false },
  { state: "OPEN", isDraft: false, isByBot: false },
  { state: "MERGED", isDraft: false, isByBot: true },
  { state: "OPEN", isDraft: true, isByBot: false },
  { state: "CLOSED", isDraft: false, isByBot: false },
  { state: "OPEN", isDraft: false, isByBot: false },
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

// Repeats the variants until there are enough, then shuffles them.
const deal = <Variant>(variants: Variant[], count: number) =>
  faker.helpers.shuffle(
    Array.from({ length: Math.ceil(count / variants.length) }, () => variants)
      .flat()
      .slice(0, count),
  );

// Counts are abbreviated from a thousand up.
const formatCount = (count: number) =>
  count < 1000 ? count : `${(count / 1000).toFixed(1)}k`;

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

const createMember = (
  organization: GitHubOrganization,
  { hasName, hasEmail }: { hasName: boolean; hasEmail: boolean },
): GitHubUser => {
  const sex = faker.person.sexType();
  const firstName = faker.person.firstName(sex);
  const lastName = faker.person.lastName();
  const login = slugify(faker.internet.username({ firstName, lastName }));

  return {
    id: nodeId("U"),
    login,
    name: hasName ? `${firstName} ${lastName}` : null,
    email: hasEmail
      ? faker.internet.exampleEmail({ firstName, lastName }).toLowerCase()
      : null,
    bio: maybe(() => faker.person.bio(), 0.7),
    company: maybe(() => `@${organization.login}`, 0.7),
    location: maybe(() => faker.location.city(), 0.7),
    websiteUrl: maybe(() => `https://${login}.example`, 0.4),
    avatarUrl: faker.image.personPortrait({ sex, size: 128 }),
    url: `https://github.com/${login}`,
    createdAt: dateBetween(daysFromReference(-3000), daysFromReference(-400)),
  };
};

const createBot = (): GitHubBot => ({
  id: nodeId("BOT"),
  login: "dependabot",
  avatarUrl: "https://avatars.githubusercontent.com/in/29110?v=4",
  url: "https://github.com/apps/dependabot",
  createdAt: dateBetween(daysFromReference(-3000), daysFromReference(-2000)),
});

/**
 * Creates a repository. The flagship is the organization's main open-source
 * project: public, licensed, and starred often enough to abbreviate the count.
 */
const createRepository = (
  organization: GitHubOrganization,
  name: string,
  isFlagship: boolean,
): GitHubRepository => {
  const visibility = isFlagship
    ? "PUBLIC"
    : faker.helpers.weightedArrayElement([
        { weight: 2, value: "PUBLIC" },
        { weight: 2, value: "PRIVATE" },
        { weight: 1, value: "INTERNAL" },
      ]);
  const isPublic = visibility === "PUBLIC";
  const team = faker.helpers.arrayElement(teams);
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
    licenseKey: maybe(
      () => faker.helpers.arrayElement(licenses).key,
      isFlagship ? 1 : 0.5,
    ),
    topics: faker.helpers.arrayElements(topics, { min: 0, max: 3 }),
    stargazerCount: formatCount(
      isPublic
        ? faker.number.int(
            isFlagship ? { min: 1000, max: 9000 } : { min: 1, max: 900 },
          )
        : 0,
    ),
    forkCount: isPublic ? faker.number.int({ max: 200 }) : 0,
    customProperties: {
      team,
      tier: faker.number.int({ min: 1, max: 3 }),
      onCall: faker.datatype.boolean(),
      contacts: { slack: `#${team}` },
    },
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
          closedAt ?? dateBetween(daysFromReference(10), daysFromReference(90)),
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
    branch: `dependabot/npm_and_yarn/${packageName}-${version}`,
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

  return faker.helpers.arrayElement(["REVIEW_REQUIRED", "CHANGES_REQUESTED"]);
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
  bot: GitHubBot;
}) => {
  const issues: GitHubIssue[] = [];
  const pullRequests: GitHubPullRequest[] = [];

  const nextNumbers = new Map(
    repositories.map((repository) => [
      repository.id,
      faker.number.int({ min: 40, max: 900 }),
    ]),
  );

  const plans = faker.helpers.shuffle([
    ...deal(issueVariants, counts.issues).map((variant) => ({
      kind: "issue" as const,
      variant,
    })),
    ...deal(pullRequestVariants, counts.pullRequests).map((variant) => ({
      kind: "pullRequest" as const,
      variant,
    })),
  ]);

  // One slot of the period per record keeps the creation dates in order.
  const slotMs =
    (referenceDate.getTime() - activityStart.getTime()) / plans.length;

  for (const [index, plan] of plans.entries()) {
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

    if (plan.kind === "issue") {
      const closedAt = plan.variant.stateReason
        ? dateBetween(createdAt, referenceDate)
        : null;

      issues.push({
        ...shared,
        ...plan.variant,
        id: nodeId("I"),
        title: capitalize(faker.helpers.fake(issueTitlePatterns)),
        url: `${repository.url}/issues/${number}`,
        state: closedAt ? "CLOSED" : "OPEN",
        authorId: faker.helpers.arrayElement(members).id,
        updatedAt: closedAt ?? dateBetween(createdAt, referenceDate),
        closedAt,
      });

      continue;
    }

    const { state, isDraft, isByBot } = plan.variant;
    const author = isByBot ? bot : faker.helpers.arrayElement(members);
    const { title, branch } = isByBot
      ? createDependencyBump()
      : {
          title: capitalize(faker.git.commitMessage()),
          branch: faker.git.branch(),
        };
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
      !isByBot &&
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
      id: nodeId("PR"),
      title,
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
      labelIds: isByBot
        ? idsOf(
            repositoryLabels.filter((label) => label.name === "dependencies"),
          )
        : shared.labelIds,
      closingIssueIds: closingIssue ? [closingIssue.id] : [],
      head: { ref: branch, sha: faker.git.commitSha() },
      base: { ref: repository.defaultBranch, sha: faker.git.commitSha() },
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
): GitHubProjectItem => {
  const estimateUnit = faker.helpers.arrayElement(["HOURS", "DAYS"]);

  return {
    id: nodeId("PVTI"),
    projectId: project.id,
    contentType: "isDraft" in content ? "PULL_REQUEST" : "ISSUE",
    contentId: content.id,
    status: pickStatus(content),
    estimate: maybe(
      () =>
        faker.number.int({ min: 1, max: estimateUnit === "HOURS" ? 16 : 5 }),
      0.75,
    ),
    estimateUnit,
    createdAt: dateBetween(content.createdAt, content.updatedAt),
    updatedAt: content.updatedAt,
  };
};

// The variants are dealt out whatever the seed. With this one, the cases left
// to chance appear as well, such as an issue that two projects track.
const defaultSeed = 3;

export const createGitHubFixtures = (seed = defaultSeed): GitHubFixtures => {
  faker.seed(seed);

  const organization = createOrganization();
  const members = deal(memberVariants, counts.members).map((variant) =>
    createMember(organization, variant),
  );
  const bot = createBot();

  const repositories = faker.helpers
    .uniqueArray(
      () => slugify(`${faker.hacker.adjective()} ${faker.hacker.noun()}`),
      counts.repositories,
    )
    .map((name, index) => createRepository(organization, name, index === 0));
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
  // Any issue or pull request can be in any project, and in more than one.
  const projectItems = faker.helpers
    .arrayElements(
      projects.flatMap((project) =>
        [...issues, ...pullRequests].map((content) => ({ project, content })),
      ),
      counts.projectItems,
    )
    .map(({ project, content }) => createProjectItem(project, content));

  return {
    organization: { ...organization, memberIds: idsOf(members) },
    users: members,
    bots: [bot],
    licenses,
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
