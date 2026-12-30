//! Bounded, identity-scoped Graph access. A successful HTTP status alone never
//! confirms a write.

use core::time::Duration;
use std::{collections::HashMap, time::Instant};

use hash_graph_temporal_versioning::{ClosedTemporalBound, OpenTemporalBound};
use reqwest::{Method, StatusCode};
use serde::Serialize;
use type_system::{
    knowledge::{
        entity::{Entity, EntityId, Link, LinkEndpoint, id::EntityUuid},
        property::{
            PropertyObjectWithMetadata, PropertyWithMetadata, metadata::PropertyProvenance,
        },
    },
    principal::{actor::ActorEntityUuid, actor_group::WebId},
};
use uuid::Uuid;

use super::{
    graph::Graph,
    request::{Create, DecisionAt, EntityQuery, Page, Patch, Record, patches, provenance},
};

pub(super) struct Job {
    pub key: String,
    pub action: String,
    pub uuid: String,
    pub entity_type: String,
    pub left: Option<String>,
    pub right: Option<String>,
    pub properties: String,
    pub decision: Option<String>,
    pub watermark: Option<String>,
    pub attempts: u32,
    pub status: String,
    pub reason: Option<String>,
}

#[derive(Serialize)]
pub(super) struct Outcome {
    pub operation_id: String,
    pub status: &'static str,
    #[serde(rename = "outcome")]
    pub reason: &'static str,
    delay_ms: Option<u64>,
    edition_id: Option<Uuid>,
    decision_start: Option<DecisionAt>,
}

#[derive(Clone)]
pub(super) struct Worker {
    pub graph: Graph,
    pub web: WebId,
    pub actor: ActorEntityUuid,
    pub instance: String,
    pub max_attempts: u32,
    pub retry_ms: u64,
    pub timeout: Duration,
}

#[derive(Clone, Copy)]
struct Problem {
    reason: &'static str,
    retry: bool,
}

const fn terminal(reason: &'static str) -> Problem {
    Problem {
        reason,
        retry: false,
    }
}
const fn transient(reason: &'static str) -> Problem {
    Problem {
        reason,
        retry: true,
    }
}

fn http_problem(status: StatusCode) -> Problem {
    match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => terminal("graph_permission"),
        StatusCode::TOO_MANY_REQUESTS => transient("graph_rate_limited"),
        StatusCode::CONFLICT | StatusCode::REQUEST_TIMEOUT => transient("graph_ambiguous"),
        code if code.is_server_error() => transient("graph_server"),
        _ => terminal("graph_rejected"),
    }
}

struct Operation {
    job: Job,
    id: EntityId,
    record: Record,
    watermark: Option<DecisionAt>,
    archive: bool,
}

struct DecodedJob {
    id: EntityId,
    record: Record,
    watermark: Option<DecisionAt>,
}

fn identity(web: WebId, uuid: &str) -> Result<EntityId, Problem> {
    Ok(EntityId {
        web_id: web,
        entity_uuid: EntityUuid::new(
            Uuid::parse_str(uuid).map_err(|_error| terminal("invalid_payload"))?,
        ),
        draft_id: None,
    })
}

fn endpoint(web: WebId, uuid: &str) -> Result<LinkEndpoint, Problem> {
    Ok(LinkEndpoint {
        entity_id: identity(web, uuid)?,
        confidence: None,
        provenance: PropertyProvenance::default(),
    })
}

impl Job {
    fn decode(&self, web: WebId) -> Result<DecodedJob, Problem> {
        let invalid = terminal("invalid_payload");
        let id = identity(web, &self.uuid)?;
        let link = match (&self.left, &self.right) {
            (None, None) => None,
            (Some(left), Some(right)) => Some(Link::Directed {
                source: endpoint(web, left)?,
                target: endpoint(web, right)?,
            }),
            _ => return Err(invalid),
        };
        let properties: PropertyObjectWithMetadata =
            serde_json::from_str(&self.properties).map_err(|_error| invalid)?;
        if !properties.metadata.is_empty() || properties.value.values().any(|prop| !matches!(prop, PropertyWithMetadata::Value(value)
            if value.metadata.data_type_id.is_some() && value.metadata.original_data_type_id.is_none()
               && value.metadata.canonical.is_empty())) || (self.action.starts_with("archive_") && !properties.value.is_empty()) {
            return Err(invalid);
        }
        let decision_at = self
            .decision
            .as_deref()
            .map(str::parse)
            .transpose()
            .map_err(|_error| invalid)?;
        let watermark = self
            .watermark
            .as_deref()
            .map(str::parse)
            .transpose()
            .map_err(|_error| invalid)?;
        let record = Record {
            entity_type: self.entity_type.parse().map_err(|_error| invalid)?,
            link,
            properties,
            decision_at,
        };
        Ok(DecodedJob {
            id,
            record,
            watermark,
        })
    }

    fn reject(self, worker: &Worker, problem: Problem) -> Outcome {
        let retry = problem.retry && self.attempts + 1 < worker.max_attempts;
        let delay_ms = retry.then(|| {
            let ceiling = worker
                .retry_ms
                .saturating_mul(1 << self.attempts.min(16))
                .min(300_000);
            let floor = ceiling >> 1;
            floor + Uuid::new_v4().as_u64_pair().0.rem_euclid(floor + 1)
        });
        Outcome {
            operation_id: self.key,
            status: if retry { "retry" } else { "failed" },
            reason: problem.reason,
            delay_ms,
            edition_id: None,
            decision_start: None,
        }
    }
}

enum Plan {
    Create(Box<Create>),
    Update(Box<Patch>),
    Confirm { edition: Uuid, start: DecisionAt },
}

impl Operation {
    fn plan(&self, worker: &Worker, existing: Option<Entity>) -> Result<Plan, Problem> {
        let source = provenance(&worker.instance);
        let expected = &self.record;
        let time = expected.decision_at;
        if time.is_some_and(|at| at > DecisionAt::now()) {
            return Err(terminal("future_decision_time"));
        }
        if let Some(item) = existing {
            let meta = &item.metadata;
            if !meta.read_only
                || meta.provenance.edition.created_by_id != worker.actor
                || meta.provenance.edition.provided != source
                || item.link_data != expected.link
                || meta.entity_type_ids.len() != 1
                || !meta.entity_type_ids.contains(&expected.entity_type)
            {
                return Err(terminal("ownership_type_or_endpoint_conflict"));
            }
            let interval = &meta.temporal_versioning.decision_time;
            let ClosedTemporalBound::Inclusive(start) = *interval.start();
            let watermark = self.watermark.map_or(start, |prior| prior.max(start));
            if !matches!(interval.end(), OpenTemporalBound::Unbounded)
                || time.is_some_and(|at| at < watermark)
            {
                return Err(terminal("historical_correction"));
            }
            let archived = meta.archived;
            let edition = meta.record_id.edition_id.into_uuid();
            let changes = if self.archive {
                Vec::new()
            } else {
                patches(expected, item).map_err(|_error| terminal("invalid_graph_metadata"))?
            };
            if self.archive == archived && changes.is_empty() {
                return Ok(Plan::Confirm { edition, start });
            }
            if time.is_some_and(|at| at <= watermark) {
                return Err(terminal("historical_correction"));
            }
            Ok(Plan::Update(Box::new(Patch {
                entity_id: self.id,
                archived: self.archive,
                properties: Some(changes),
                provenance: source,
                decision_time: time,
            })))
        } else {
            if self.archive || self.watermark.is_some() {
                return Err(terminal("missing_graph_identity"));
            }
            Ok(Plan::Create(Box::new(Create::new(
                self.id, expected, source,
            ))))
        }
    }

    fn confirm(self, edition: Uuid, start: DecisionAt, outcome: &'static str) -> Outcome {
        Outcome {
            operation_id: self.job.key,
            status: "confirmed",
            reason: outcome,
            delay_ms: None,
            edition_id: Some(edition),
            decision_start: Some(start),
        }
    }
}

struct Pending<T> {
    operation: Operation,
    body: T,
}

impl Worker {
    async fn request<T: serde::de::DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: &(impl Serialize + Sync + ?Sized),
    ) -> Result<T, Problem> {
        let started = Instant::now();
        let result = self
            .graph
            .post_json(method.clone(), path, body)
            .timeout(self.timeout)
            .send()
            .await;
        tracing::info!(%method, path, status = result.as_ref().map_or(0, |response| response.status().as_u16()),
            elapsed_ms = started.elapsed().as_millis(), "Graph request");
        let response = result.map_err(|_error| transient("graph_transport"))?;
        if !response.status().is_success() {
            return Err(http_problem(response.status()));
        }
        response
            .json()
            .await
            .map_err(|_error| transient("invalid_graph_response"))
    }

    async fn read(&self, ops: &[Operation]) -> Result<HashMap<EntityId, Entity>, Problem> {
        let query = EntityQuery::identities(self.web, ops.iter().map(|op| op.id.entity_uuid));
        let page: Page = self.request(Method::POST, "entities/query", &query).await?;
        if page.cursor.is_some() {
            return Err(transient("truncated_read"));
        }
        let mut records = HashMap::new();
        for item in page.entities {
            let id = item.metadata.record_id.entity_id;
            if !ops.iter().any(|op| op.id == id) || records.insert(id, item).is_some() {
                return Err(terminal("unexpected_graph_identity"));
            }
        }
        Ok(records)
    }

    async fn write(
        &self,
        method: Method,
        writes: Vec<Pending<impl Serialize + Sync>>,
        outcomes: &mut Vec<Outcome>,
    ) {
        if writes.is_empty() {
            return;
        }
        let (ops, bodies): (Vec<_>, Vec<_>) = writes
            .into_iter()
            .map(|write| (write.operation, write.body))
            .unzip();
        let result: Result<Vec<Entity>, _> =
            self.request(method.clone(), "entities/bulk", &bodies).await;
        let records =
            match result {
                Ok(items) => {
                    let mut records = HashMap::with_capacity(items.len());
                    for item in items {
                        let id = item.metadata.record_id.entity_id;
                        if !ops.iter().any(|op| op.id == id) || records.insert(id, item).is_some() {
                            outcomes.extend(ops.into_iter().map(|op| {
                                op.job.reject(self, transient("unexpected_bulk_identity"))
                            }));
                            return;
                        }
                    }
                    records
                }
                Err(problem) => {
                    // A failed bulk request can hide one bad row. Persist isolation
                    // across crashes rather than recursively resending the whole batch.
                    let problem = if ops.len() > 1
                        && matches!(
                            problem.reason,
                            "graph_rejected" | "graph_server" | "graph_ambiguous"
                        ) {
                        transient("isolate_batch")
                    } else {
                        problem
                    };
                    outcomes.extend(ops.into_iter().map(|op| op.job.reject(self, problem)));
                    return;
                }
            };
        let mut records = records;
        for op in ops {
            let item = records.remove(&op.id);
            let plan = item.map(|item| op.plan(self, Some(item)));
            outcomes.push(match plan {
                Some(Ok(Plan::Confirm { edition, start }))
                    if op.record.decision_at.is_none_or(|at| at == start) =>
                {
                    let outcome = if op.archive {
                        "archived"
                    } else if method == Method::POST {
                        "created"
                    } else {
                        "patched"
                    };
                    op.confirm(edition, start, outcome)
                }
                _ => op.job.reject(self, transient("unverified_graph_response")),
            });
        }
    }

    pub(super) async fn run(&self, jobs: Vec<Job>) -> Vec<Outcome> {
        let mut outcomes = Vec::new();
        let mut ops = Vec::new();
        for job in jobs {
            match job.decode(self.web) {
                Ok(DecodedJob {
                    id,
                    record,
                    watermark,
                }) => ops.push(Operation {
                    archive: job.action.starts_with("archive_"),
                    job,
                    id,
                    record,
                    watermark,
                }),
                Err(error) => outcomes.push(job.reject(self, error)),
            }
        }
        if ops.is_empty() {
            return outcomes;
        }
        let mut existing = match self.read(&ops).await {
            Ok(existing) => existing,
            Err(problem) => {
                outcomes.extend(ops.into_iter().map(|op| op.job.reject(self, problem)));
                return outcomes;
            }
        };
        let mut creates = Vec::new();
        let mut updates = Vec::new();
        for op in ops {
            match op.plan(self, existing.remove(&op.id)) {
                Ok(Plan::Confirm { edition, start }) => {
                    let outcome = if op.job.status == "sending" || op.job.attempts > 0 {
                        "recovered"
                    } else {
                        "unchanged"
                    };
                    outcomes.push(op.confirm(edition, start, outcome));
                }
                Ok(_) if op.job.attempts >= self.max_attempts => {
                    outcomes.push(op.job.reject(self, terminal("attempt_limit")));
                }
                Ok(Plan::Create(body)) => creates.push(Pending {
                    operation: op,
                    body: *body,
                }),
                Ok(Plan::Update(body)) => updates.push(Pending {
                    operation: op,
                    body: *body,
                }),
                Err(error) => outcomes.push(op.job.reject(self, error)),
            }
        }
        self.write(Method::POST, creates, &mut outcomes).await;
        self.write(Method::PATCH, updates, &mut outcomes).await;
        outcomes
    }
}
