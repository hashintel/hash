# Linear

Collects a Linear workspace over Linear's GraphQL API. Each table holds one Linear entity type, with one row per entity, keyed by Linear's `id`.

Every table is read from its own top-level list and asks only for the rows whose `updatedAt` is newer than the last collection. Archived rows are included.

This describes `source.v1.yaml`: 29 tables, 633 columns and 103 references. Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

| Table                | Linear type      | Columns | Refers to                                                                               |
| -------------------- | ---------------- | ------- | --------------------------------------------------------------------------------------- |
| `issues`             | Issue            | 59      | teams, users, workflow_states, cycles, projects, project_milestones, comments, issues   |
| `comments`           | Comment          | 25      | issues, users, projects, project_updates, initiatives, initiative_updates, comments     |
| `attachments`        | Attachment       | 16      | issues, users                                                                           |
| `issue_labels`       | IssueLabel       | 15      | teams, users, issue_labels                                                              |
| `workflow_states`    | WorkflowState    | 11      | teams, workflow_states                                                                  |
| `teams`              | Team             | 59      | cycles, workflow_states, teams                                                          |
| `users`              | User             | 32      |                                                                                         |
| `cycles`             | Cycle            | 24      | teams, cycles                                                                           |
| `projects`           | Project          | 52      | users, issues, project_updates                                                          |
| `project_milestones` | ProjectMilestone | 12      | projects                                                                                |
| `project_updates`    | ProjectUpdate    | 18      | projects, users                                                                         |
| `project_labels`     | ProjectLabel     | 16      | teams, users, project_labels                                                            |
| `initiatives`        | Initiative       | 37      | teams, users, initiative_updates, initiatives                                           |
| `initiative_updates` | InitiativeUpdate | 17      | initiatives, users                                                                      |
| `initiative_labels`  | InitiativeLabel  | 14      | users, initiative_labels                                                                |
| `documents`          | Document         | 30      | users, teams, issues, projects, initiatives, cycles, releases, documents                |
| `customers`          | Customer         | 19      | users                                                                                   |
| `customer_needs`     | CustomerNeed     | 16      | customers, issues, projects, comments, attachments, users                               |
| `custom_views`       | CustomView       | 23      | teams, users                                                                            |
| `emojis`             | Emoji            | 9       | users                                                                                   |
| `releases`           | Release          | 23      | release_pipelines, release_stages, users                                                |
| `release_notes`      | ReleaseNote      | 13      | releases, release_pipelines                                                             |
| `release_pipelines`  | ReleasePipeline  | 16      | release_notes                                                                           |
| `release_stages`     | ReleaseStage     | 10      | release_pipelines                                                                       |
| `agent_activities`   | AgentActivity    | 12      | comments, users                                                                         |
| `agent_skills`       | AgentSkill       | 18      | users, agent_skills                                                                     |
| `audit_entries`      | AuditEntry       | 11      | users                                                                                   |
| `usage_alerts`       | UsageAlert       | 7       |                                                                                         |
| `jira_projects`      | JiraProject      | 19      | teams, users                                                                            |

`audit_entries` and `usage_alerts` need a key with admin rights, and `jira_projects` needs a feature of the workspace to be enabled.

`inventory.json` lists the other 91 entity types of Linear's schema, which are not collected.

## What a person wrote

`vendor.yaml` holds:

- **The connection:** the API address and how the key is sent.
- **How changes are found:** the field `updatedAt`, and how a list is filtered by it.
- **The limits:** the page size, and Linear's limit on the cost of one query.
- **The types:** the dlt type of each scalar of the schema.
- **What to leave out:** `skip`, which is empty today.

## What is generated

Everything else comes from Linear's schema. The schema names the type each field refers to, so every table, column, key and reference is generated, and none of the 103 references is declared by hand. A table is written for each of the 29 types that has its own list and a filter on `updatedAt`.

## Commands

```sh
uv run sources.py pin linear
uv run sources.py inventory linear
uv run sources.py generate linear
uv run sources.py check linear
LINEAR_API_KEY=... uv run sources.py run linear --secret-from LINEAR_API_KEY
```

The [main README](../../README.md) says what each step does.
