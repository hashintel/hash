# GitHub

Collects a GitHub repository and its organization over GitHub's REST API. Each table has one row per item, keyed by GitHub's numeric `id` unless the table says otherwise.

The repository is named by the settings `owner` and `repo`, and the organization by `org`.

This describes `source.v1.yaml`: 20 tables, 481 columns and 42 references. Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

## Tables read from a list

The paths are below `/repos/{owner}/{repo}` unless they start with `/orgs`.

| Table                          | List                                | Changed rows are found by                | Refers to                                  |
| ------------------------------ | ----------------------------------- | ---------------------------------------- | ------------------------------------------ |
| `issues`                       | `/issues`                           | the `since` parameter                    | users                                      |
| `issue_comments`               | `/issues/comments`                  | the `since` parameter                    | issues, users                              |
| `issue_events`                 | `/issues/events`                    | reading newest first, up to the cursor   | issues, users                              |
| `pull_requests`                | `/pulls`                            | reading newest first, up to the cursor   | issues, users                              |
| `pull_request_review_comments` | `/pulls/comments`                   | the `since` parameter                    | pull_requests, pull_request_reviews, users |
| `workflows`                    | `/actions/workflows`                | reading the whole list                   |                                            |
| `workflow_runs`                | `/actions/runs`                     | the `created` parameter                  | workflows, repositories, users             |
| `repositories`                 | `/orgs/{org}/repos`                 | reading newest first, up to the cursor   | users                                      |
| `organization_members`         | `/orgs/{org}/members`               | reading the whole list                   | users                                      |
| `teams`                        | `/orgs/{org}/teams`                 | reading the whole list                   | teams                                      |

## Tables read once per row of a parent

| Table                  | List                                        | Parent        | Key                     | Refers to     |
| ---------------------- | ------------------------------------------- | ------------- | ----------------------- | ------------- |
| `pull_request_reviews` | `/pulls/{pull_number}/reviews`              | pull_requests | `id`                    | pull_requests, users |
| `pull_request_commits` | `/pulls/{pull_number}/commits`              | pull_requests | `pull_request_id`, `sha` | pull_requests |
| `workflow_jobs`        | `/actions/runs/{run_id}/jobs`               | workflow_runs | `id`                    | workflow_runs |
| `issue_sub_issues`     | `/issues/{issue_number}/sub_issues`         | issues        | `parent_issue_id`, `id` | issues, users |
| `issue_blocked_by`     | `/issues/{issue_number}/dependencies/blocked_by` | issues   | `blocked_issue_id`, `id` | issues, users |
| `team_members`         | `/orgs/{org}/teams/{team_slug}/members`     | teams         | `team_id`, `user_id`    | teams, users  |

## Tables filled from the rows of other tables

| Table             | Filled from                                                              | Key                    | Refers to      |
| ----------------- | ------------------------------------------------------------------------ | ---------------------- | -------------- |
| `users`           | every user object inside the rows of the tables above, in 27 properties, and the rows of the two lists of members | `id` |                |
| `labels`          | the labels inside each issue                                             | `id`                   |                |
| `issue_labels`    | one row per label of an issue                                            | `issue_id`, `label_id` | issues, labels |
| `issue_assignees` | one row per assignee of an issue                                         | `issue_id`, `user_id`  | issues, users  |

GitHub has no list of everyone who appears in a repository. `users` holds the users that the collected rows mention, with the `type` that says whether one is a user, a bot or an organization.

A member of the organization and a member of a team is a user. So the two lists of members fill `users` as well, and their own tables keep what is theirs: `organization_members` the user's id, and `team_members` the team's id, the user's id, the role and whether it is inherited. Every member so has a row in `users`, whether or not the member did anything in the repository.

## Notes

GitHub's issues list also returns pull requests, so `issues` holds a row for every pull request as well. A comment and a pull request name their issue by its address, so their reference is from `issue_url` to `issues.url`.

`workflow_runs` is read from the time a run was created. A run that was still in progress when it was collected keeps that state.

A label or an assignee that is removed from an issue keeps its row in `issue_labels` or `issue_assignees`.

`inventory.json` lists all 332 lists of GitHub's REST API.

## What a person wrote

An OpenAPI description states neither which lists matter nor how they relate, so `vendor.yaml` holds more than for a GraphQL source:

- **The connection:** the API address, the headers, how the token is sent, and how lists are paged.
- **How changes are found:** the field `updated_at`, and the parameters that ask a list for changed rows or sort it by change time.
- **The 20 tables.** For each one:
  - the list it is read from and its parameters, such as `state: all`
  - the parent, where a list exists once per row of another table, and the field of the parent that fills the address
  - the key, where `id` alone does not name a row
  - the cursor, where the description names no way to ask for changes
  - the objects and arrays inside a row that become tables of their own
- **9 references** that connect the lists. Three go by address, because the row holds no id: a comment and a pull request name their issue by `issue_url`, and a review comment names its pull request by `pull_request_url`. One is from a team to its parent team.
- **What to leave out:** `skip`, which is empty today. A skipped table stays defined and is not generated.

## What is generated

- **The 481 columns,** with their types and whether they can be null, from the schema of each list's items.
- **How changed rows are found,** for a list that takes `since` or can be sorted by change time.
- **33 of the 42 references:** to `users` from every column that holds a user and from the two lists of members, to the parent, and both sides of a link table. A review gets the id of the pull request it was read for, so its reference points at the key.

## Commands

```sh
uv run sources.py pin github
uv run sources.py inventory github
uv run sources.py generate github
uv run sources.py check github
GITHUB_TOKEN=... uv run sources.py run github --secret-from GITHUB_TOKEN \
  --set owner=hashintel --set repo=hash --set org=hashintel --since 2026-11-23T00:00:00Z
```

`pin` downloads GitHub's whole description into `description.whole.json`, which git does not keep, and cuts `description.json` from it: the lists of the tables and every schema they refer to. After a table is added to `vendor.yaml`, `pin --cached` cuts it again without a download.

The [main README](../../README.md) says what each step does.
