# Linear

Collects a Linear workspace over Linear's GraphQL API. Each table holds one Linear entity type, with one row per entity, keyed by Linear's `id`.

## Tables

This describes `source.v1.yaml`: 18 tables, 470 columns and 78 references. Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

| Table                | Linear type      | Columns | Refers to                                                                             |
| -------------------- | ---------------- | ------- | ------------------------------------------------------------------------------------- |
| `issues`             | Issue            | 59      | teams, users, workflow_states, cycles, projects, project_milestones, comments, issues |
| `comments`           | Comment          | 25      | issues, users, projects, project_updates, initiatives, initiative_updates, comments   |
| `attachments`        | Attachment       | 16      | issues, users                                                                         |
| `issue_labels`       | IssueLabel       | 15      | teams, users, issue_labels                                                            |
| `workflow_states`    | WorkflowState    | 11      | teams, workflow_states                                                                |
| `teams`              | Team             | 58      | cycles, workflow_states, teams                                                        |
| `users`              | User             | 31      |                                                                                       |
| `cycles`             | Cycle            | 24      | teams, cycles                                                                         |
| `projects`           | Project          | 52      | users, issues, project_updates                                                        |
| `project_milestones` | ProjectMilestone | 12      | projects                                                                              |
| `project_updates`    | ProjectUpdate    | 18      | projects, users                                                                       |
| `project_labels`     | ProjectLabel     | 16      | teams, users, project_labels                                                          |
| `initiatives`        | Initiative       | 37      | teams, users, initiative_updates, initiatives                                         |
| `initiative_updates` | InitiativeUpdate | 17      | initiatives, users                                                                    |
| `initiative_labels`  | InitiativeLabel  | 14      | users, initiative_labels                                                              |
| `documents`          | Document         | 30      | users, teams, issues, projects, initiatives, cycles, documents                        |
| `customers`          | Customer         | 19      | users                                                                                 |
| `customer_needs`     | CustomerNeed     | 16      | customers, issues, projects, comments, attachments, users                             |

Every table, column, key and reference is generated from Linear's schema, which names the type each field refers to. None of the 78 references is declared by hand.

## Changes

Every table is read from its own top-level list and asks only for the rows whose `updatedAt` is at or after the newest one that the last collection read. dlt does not write the row at that time again. Archived rows are included.

Each list is read in the order of `updatedAt`, newest change first. A list is read page by page while the workspace changes. In Linear's own order, by creation, a row that changes after its page was read stays on that page, and a later page can give a row that changed after it. The time that is kept for the next collection would then be past a change that was never read. In the order of `updatedAt` a row that changes during a collection moves to the front of the list, which is already read: the collection sees none of these changes, the time it keeps is older than all of them, and the next collection reads them. Linear does not say how a page continues after a row that has just changed, so whether a row can be skipped there is not proven.

## What is not collected

Linear's schema gives 11 more types a list of their own that can be asked for changes. `vendor.yaml` lists them under `skip`:

- **`audit_entries` and `usage_alerts`** need access to the audit log and the permission to see billing.
- **`jira_projects`** holds what an import from Jira left behind.
- **`custom_views` and `emojis`** are settings of the app.
- **`releases`, `release_notes`, `release_pipelines`, `release_stages`, `agent_activities` and `agent_skills`** belong to features that a workspace has to turn on.

Two columns are listed there as well: `teams.cycle_calender_url` and `users.calendar_hash`. They are for the addresses of calendar feeds, which a calendar app reads without signing in to Linear.

`inventory.json` lists the other 91 entity types of Linear's schema, which are not collected.

Not defined either, because a pull cannot follow them:

- **Issue relations, team memberships, project statuses and the links of initiatives to projects** have a list each, and the list cannot be asked for changes.
- **Reactions** have no list of their own. Only a webhook reports them.

## Limits

- **A permanent deletion is not seen.** Linear deletes a label, a milestone or a customer at once, and removes a trashed issue or team for good after 30 days. The row is then absent from its list, and a list that is asked for changed rows never says so.
- **A cycle that Linear archives by itself keeps its `updatedAt`.** So that change is not collected until the cycle changes in another way. An issue that Linear archives by itself does arrive as a changed row.
- **Lost access looks like a deletion.** The key sees what its owner sees. When the owner leaves a private team, that team's rows stop arriving.

## Unproven

- **Whether an edit of only the text of an issue, a document or a project moves its `updatedAt`.** If it does not, such an edit is not collected.
- **Whether a row can be skipped where a page continues after a row that has just changed.** Linear does not say how a page continues there.
- **Whether trashing arrives as a changed row.**
