# GitHub

Collects a GitHub repository and its organization over GitHub's REST API. Each table has one row per item, keyed by GitHub's numeric `id` unless the table says otherwise.

The repository is named by the settings `owner` and `repo`, and the organization by `org`.

This describes `source.v1.yaml`: 20 tables, 522 columns and 39 relations.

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
| `organization_members`         | `/orgs/{org}/members`               | reading the whole list                   |                                            |
| `teams`                        | `/orgs/{org}/teams`                 | reading the whole list                   |                                            |

## Tables read once per row of a parent

| Table                  | List                                        | Parent        | Key                     | Refers to     |
| ---------------------- | ------------------------------------------- | ------------- | ----------------------- | ------------- |
| `pull_request_reviews` | `/pulls/{pull_number}/reviews`              | pull_requests | `id`                    | pull_requests, users |
| `pull_request_commits` | `/pulls/{pull_number}/commits`              | pull_requests | `pull_request_id`, `sha` | pull_requests |
| `workflow_jobs`        | `/actions/runs/{run_id}/jobs`               | workflow_runs | `id`                    | workflow_runs |
| `issue_sub_issues`     | `/issues/{issue_number}/sub_issues`         | issues        | `parent_issue_id`, `id` | issues, users |
| `issue_blocked_by`     | `/issues/{issue_number}/dependencies/blocked_by` | issues   | `blocked_issue_id`, `id` | issues, users |
| `team_members`         | `/orgs/{org}/teams/{team_slug}/members`     | teams         | `team_id`, `id`         | teams         |

## Tables filled from the rows of other tables

| Table             | Filled from                                                              | Key                    | Refers to      |
| ----------------- | ------------------------------------------------------------------------ | ---------------------- | -------------- |
| `users`           | every user object inside the rows of the tables above, in 27 properties  | `id`                   |                |
| `labels`          | the labels inside each issue                                             | `id`                   |                |
| `issue_labels`    | one row per label of an issue                                            | `issue_id`, `label_id` | issues, labels |
| `issue_assignees` | one row per assignee of an issue                                         | `issue_id`, `user_id`  | issues, users  |

GitHub has no list of everyone who appears in a repository. `users` holds the users that the collected rows mention, with the `type` that says whether one is a user, a bot or an organization.

## Notes

GitHub's issues list also returns pull requests, so `issues` holds a row for every pull request as well. A comment and a pull request name their issue by its address, so their relation is from `issue_url` to `issues.url`.

`workflow_runs` is read from the time a run was created. A run that was still in progress when it was collected keeps that state.

A label or an assignee that is removed from an issue keeps its row in `issue_labels` or `issue_assignees`.

`inventory.json` lists all 332 lists of GitHub's REST API.
