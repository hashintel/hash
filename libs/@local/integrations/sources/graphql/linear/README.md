# Linear

Collects a Linear workspace over Linear's GraphQL API. Each table holds one Linear entity type, with one row per entity, keyed by Linear's `id`.

Every table is read from its own top-level list and asks only for the rows whose `updatedAt` is newer than the last collection. Archived rows are included.

This describes `source.v1.yaml`: 29 tables, 633 columns and 103 relations.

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

## How the files are made

| Step                                 | Done by            | Result                                                                                                  |
| ------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------- |
| 1. Write `vendor.yaml`               | a person           | The settings Linear's schema does not state                                                             |
| 2. Download the schema               | `pin_schema.py`    | `schema.graphql`                                                                                        |
| 3. List every entity type            | `inventory.py`     | `inventory.json`: 120 types, each with how it is reached and whether its list can be asked for changes  |
| 4. Choose the tables to leave out    | a person           | `skip` in `vendor.yaml`: the names of the tables. It is empty today                                     |
| 5. Generate the tables               | `generate.py`      | `source.v1.yaml`: a table for each of the 29 types with its own list and a filter on `updatedAt`        |
| 6. Check the file against the schema | `check_source.py`  | A report of the columns and relations the schema does not support                                       |
| 7. Collect and check the data        | `run.py`           | A local DuckDB file, and the counts of repeated ids and of relations without a row                      |

A person decides two things:

- **The settings in `vendor.yaml`:** the API address and how the key is sent, the field that holds the time of the last change, how a list is filtered by it, the page size, and the dlt type of each scalar.
- **Which tables to leave out,** also in `vendor.yaml`.

Everything else comes from Linear's schema. The schema names the type each field refers to, so the script writes every column, key and relation, and none of the 103 relations is declared by hand.
