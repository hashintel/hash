mod faulty;

use alloc::sync::Arc;
use core::error::Error;

use error_stack::Report;
use object_store::{aws::AmazonS3Builder, memory::InMemory};
use testcontainers::{
    ContainerAsync, ImageExt as _,
    core::{CmdWaitFor, ExecCommand},
    runners::AsyncRunner as _,
};
use testcontainers_modules::minio::MinIO;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};
use uuid::Uuid;

pub(crate) use self::faulty::{Fault, FaultyStore};
use crate::{Integration, RunId, StartInput, Storage, start};

const WEB: Uuid = Uuid::from_u128(0x0000_0000_0000_4000_8000_0000_0000_0001);
const INTEGRATION: Uuid = Uuid::from_u128(0x0000_0000_0000_4000_8000_0000_0000_0002);

/// An integration with Linear whose IDs are always the same.
pub(crate) fn linear() -> Integration {
    Integration::new(WebId::new(WEB), "linear", EntityUuid::new(INTEGRATION))
        .expect("should be an integration")
}

pub(crate) fn memory() -> Storage {
    Storage::new(Arc::new(InMemory::new()), linear())
}

pub(crate) fn start_input(run: RunId) -> StartInput {
    StartInput {
        run,
        submitted_at: OffsetDateTime::parse("2026-07-22T10:00:00Z", &Rfc3339)
            .expect("should be an RFC 3339 time"),
        source_version: 2,
    }
}

pub(crate) async fn started(storage: &Storage, run: RunId) {
    start(storage, start_input(run))
        .await
        .expect("should start the run");
}

/// `result` without the report around its error.
pub(crate) fn plain<T, E: Error + Copy + Send + Sync + 'static>(
    result: Result<T, Report<E>>,
) -> Result<T, E> {
    result.map_err(|report| *report.current_context())
}

pub(crate) fn error_of<T, E: Error + Copy + Send + Sync + 'static>(
    result: Result<T, Report<E>>,
) -> E {
    plain(result).err().expect("should fail")
}

/// Starts MinIO with an empty `integrations` bucket and returns it with its API port.
pub(crate) async fn minio() -> (ContainerAsync<MinIO>, u16) {
    let minio = MinIO::default()
        .with_name("ghcr.io/hashdeps/minio")
        .with_tag("RELEASE.2025-09-07T16-13-09Z")
        .start()
        .await
        .expect("the MinIO fixture should start");
    minio
        .exec(
            ExecCommand::new([
                "sh",
                "-c",
                "mc alias set local http://localhost:9000 minioadmin minioadmin && mc mb \
                 local/integrations",
            ])
            .with_cmd_ready_condition(CmdWaitFor::exit_code(0)),
        )
        .await
        .expect("should create the bucket");
    let port = minio
        .get_host_port_ipv4(9000)
        .await
        .expect("the MinIO port should be mapped");
    (minio, port)
}

/// The settings to reach MinIO on `port`.
pub(crate) fn minio_settings(port: u16) -> AmazonS3Builder {
    AmazonS3Builder::new()
        .with_region("us-east-1")
        .with_endpoint(format!("http://localhost:{port}"))
        .with_allow_http(true)
        .with_access_key_id("minioadmin")
        .with_secret_access_key("minioadmin")
}
