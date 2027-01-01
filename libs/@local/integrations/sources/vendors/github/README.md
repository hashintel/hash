# GitHub

Collects a GitHub repository and its organization over GitHub's REST API. Each table has one row per item, keyed by GitHub's numeric `id` unless the table says otherwise.

The repository is named by the settings `owner` and `repo`, and the organization by `org`.

## Tables

This describes `source.v1.yaml`: 16 tables, 343 columns and 33 references. Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

### Read from a list

The paths are below `/repos/{owner}/{repo}` unless they start with `/orgs`.

| Table                          | List                  | Changed rows are found by              | Refers to                                  |
| ------------------------------ | --------------------- | -------------------------------------- | ------------------------------------------ |
| `issues`                       | `/issues`             | the `since` parameter                  | milestones, users                          |
| `issue_comments`               | `/issues/comments`    | the `since` parameter                  | issues, users                              |
| `issue_events`                 | `/issues/events`      | reading newest first, up to the cursor | issues, users                              |
| `pull_requests`                | `/pulls`              | reading newest first, up to the cursor | issues, milestones, users                  |
| `labels`                       | `/labels`             | reading the whole list                 | users                                      |
| `milestones`                   | `/milestones`         | reading the whole list                 | users                                      |
| `pull_request_review_comments` | `/pulls/comments`     | the `since` parameter                  | pull_requests, pull_request_reviews, users |
| `repositories`                 | `/orgs/{org}/repos`   | reading newest first, up to the cursor | users                                      |
| `organization_members`         | `/orgs/{org}/members` | reading the whole list                 | users                                      |
| `teams`                        | `/orgs/{org}/teams`   | reading the whole list                 | teams                                      |

### Read once per row of a parent

| Table                  | List                                    | Parent        | Key                      | Refers to            |
| ---------------------- | --------------------------------------- | ------------- | ------------------------ | -------------------- |
| `pull_request_reviews` | `/pulls/{pull_number}/reviews`          | pull_requests | `id`                     | pull_requests, users |
| `pull_request_commits` | `/pulls/{pull_number}/commits`          | pull_requests | `pull_request_id`, `sha` | pull_requests        |
| `team_members`         | `/orgs/{org}/teams/{team_slug}/members` | teams         | `team_id`, `user_id`     | teams, users         |

### Filled from the rows of other tables

| Table             | Filled from                                                                                                       | Key                    | Refers to      |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------- | -------------- |
| `users`           | every user object inside the rows of the tables above, in 21 properties, and the rows of the two lists of members | `id`                   |                |
| `issue_labels`    | one row per label of an issue                                                                                     | `issue_id`, `label_id` | issues, labels |
| `issue_assignees` | one row per assignee of an issue                                                                                  | `issue_id`, `user_id`  | issues, users  |

GitHub has no list of everyone who appears in a repository. `users` holds the users that the collected rows mention, with the `type` that says whether one is a user, a bot or an organization.

A member of the organization and a member of a team is a user. So the two lists of members fill `users` as well, and their own tables keep what is theirs: `organization_members` the user's id, and `team_members` the team's id, the user's id, the role and whether it is inherited. Every member so has a row in `users`, whether or not the member did anything in the repository.

GitHub's issues list also returns pull requests, so `issues` holds a row for every pull request as well. A comment and a pull request name their issue by its address, so their reference is from `issue_url` to `issues.url`.

## Changes

The tables above say how each list finds its changed rows. A table that is read per row of a parent is read again for every parent row that a collection reads.

`labels` and `milestones` are read in full on every collection. So `labels` holds every label of the repository, also one that no issue carries, with its current name.

## What is not collected

`vendor.yaml` defines five tables and lists them under `skip`.

**One column,** `repositories.temp_clone_token`, is listed there as well. It is for a key that reads a private repository's code for five minutes.

**The sub-issues and the blockers of an issue,** `issue_sub_issues` and `issue_blocked_by`. They would be read when GitHub reports the issue as changed, and adding or removing a sub-issue or a blocker changes neither of the two issues for GitHub. So the two tables would hold the links of an issue as they were when the issue last changed in another way.

- **The change itself is not missed.** The next collection writes it as a row of `issue_events`: `sub_issue_added` or `sub_issue_removed` on the parent, `parent_issue_added` or `parent_issue_removed` on the sub-issue, `blocked_by_added` or `blocked_by_removed` on the issue that is blocked, and `blocking_added` or `blocking_removed` on the one that blocks. The row names the other issue by its number.
- **Three columns of `issues` follow late for the same reason:** `sub_issues_summary`, `issue_dependencies_summary` and `parent_issue_url`.
- **With GitHub's webhooks the two tables can be collected.** The webhooks `sub_issues` and `issue_dependencies` report each of the eight changes as it happens. A webhook reports only what happens after it is set up, so the links that exist before are still read per issue. The source does not use webhooks.

**The workflows, their runs and the jobs of a run,** `workflows`, `workflow_runs` and `workflow_jobs`. A run changes until it ends, which is up to 35 days after it was created, and it can be run again up to 30 days after. So the runs of the last 35 days would be read again on every collection, and the jobs are one request per run.

`inventory.json` lists all 333 lists of GitHub's REST API.

**The commits of the repository,** as a list of their own. Asked by date, a pull skips a commit that is merged later with an older date. A push event names each commit. The commits of a pull request are in `pull_request_commits`.

## Limits

- **The hourly limit of requests fails a collection.** A request that GitHub refuses because requests come too fast is sent again. When the requests of the hour are used up the collection fails, and nothing of it is kept. Every pull request takes two requests, so the first collection of a repository with thousands of them can need more than an hour allows.
- **A label or a milestone that is deleted keeps its row.**
- **A label or an assignee that is removed from an issue keeps its row** in `issue_labels` or `issue_assignees`.

GitHub can show a change late, with a time that is earlier than a row a collection has already read. A collection that runs in between keeps a cursor past that change and does not read it:

- **A review can be missed until its pull request changes again.** A review or a comment of a review gives its pull request the time of the review, and the list shows that time about ten seconds later.
- **An event can be missed for good.** GitHub can list an event some seconds after a newer one, and an event never changes. The events that were seen to arrive late are those of a sub-issue.

The way to close both gaps is GitHub's webhooks: a webhook reports each change as it happens, whatever its time. The source does not use webhooks.

- **A read of several pages can skip a row.** `issues`, `issue_comments` and `pull_request_review_comments` are read oldest first, page by page. A row that changes during the read moves to the end of the list, and the row at the start of the next page moves up onto a page already read. That row is read again only when it changes next. A later collection that finds fewer than 100 changed rows reads one page, so this concerns a first collection and a long catch-up. The lists are read oldest first because of the end after 30,000 rows, below.
- **The lists of events and of comments end after 30,000 rows.** On public repositories GitHub returned nothing past page 300 of `/issues/events` and of `/issues/comments`, and it documents no such end. A first collection of a repository with more rows holds only the first 30,000 that each list returns.

## The recorded answers

The cases in [`cases`](cases) were recorded from a private repository made for them. `github-samples`, GitHub's account for examples, stands in for the repository's owner and for the person who worked in it, in the answers and in the addresses of the requests. The repository does not exist under that name: to record a new case, put the real owner into its `values` and its `requests`, and replace the owner and the person again afterwards.
