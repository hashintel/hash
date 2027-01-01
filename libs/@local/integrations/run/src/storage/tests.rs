use bytes::Bytes;
use rstest::rstest;
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};
use uuid::Uuid;

use super::{Integration, Storage, StorageError};
use crate::testing::{error_of, linear, minio, minio_settings};

const BUCKET: &str = "s3://integrations";
const KEY: &str = "runs/run/run.json";

#[test]
fn place_is_stable() {
    let storage = Storage::open(minio_settings(9000), "s3://integrations/prefix/", linear())
        .expect("should open the bucket");
    assert_eq!(
        storage.uri(),
        "s3://integrations/prefix/tenants/00000000-0000-4000-8000-000000000001/integrations/\
         linear/00000000-0000-4000-8000-000000000002",
        "the place should not change, because it is a storage format"
    );
}

#[rstest]
#[case::empty("")]
#[case::parent("..")]
#[case::two_segments("acme/other")]
#[case::encoded("acme#1")]
fn integration_invalid_vendor(#[case] vendor: &str) {
    let web = WebId::new(Uuid::now_v7());
    let id = EntityUuid::new(Uuid::now_v7());
    assert_eq!(
        error_of(Integration::new(web, vendor, id)),
        StorageError::InvalidIntegration
    );
}

/// `run.json` could be written with such an ID, but not read back, which blocks the integration.
#[rstest]
#[case::web(Uuid::from_u128(1), Uuid::now_v7())]
#[case::integration(Uuid::now_v7(), Uuid::from_u128(1))]
fn integration_invalid_id(#[case] web: Uuid, #[case] id: Uuid) {
    assert_eq!(
        error_of(Integration::new(
            WebId::new(web),
            "linear",
            EntityUuid::new(id)
        )),
        StorageError::InvalidIntegration
    );
}

/// The bucket would store the prefix under another name than the one a stage is given.
#[rstest]
#[case::encoded("s3://integrations/a#b")]
#[case::empty_segment("s3://integrations/a//b")]
#[case::no_name("s3:///prefix")]
#[case::other_scheme("file://integrations")]
fn open_invalid_bucket(#[case] bucket: &str) {
    assert_eq!(
        error_of(Storage::open(minio_settings(9000), bucket, linear())),
        StorageError::InvalidBucket
    );
}

#[tokio::test]
async fn s3_errors_are_not_missing_files() {
    let (_minio, port) = minio().await;
    let storage = Storage::open(
        minio_settings(port).with_secret_access_key("wrong"),
        BUCKET,
        linear(),
    )
    .expect("should open the bucket");

    assert_eq!(
        error_of(storage.read_versioned(KEY).await),
        StorageError::Read
    );
    assert_eq!(
        error_of(storage.replace_if(KEY, None, Bytes::new()).await),
        StorageError::Write
    );
}

/// The rule that keeps an integration to one run, on S3.
#[tokio::test]
async fn s3_replace_if_unchanged() {
    let (_minio, port) = minio().await;
    let storage =
        Storage::open(minio_settings(port), BUCKET, linear()).expect("should open the bucket");
    let write = async |expected, bytes| {
        storage
            .replace_if(KEY, expected, Bytes::from_static(bytes))
            .await
            .expect("should reach the store")
    };
    let read = async || {
        storage
            .read_versioned(KEY)
            .await
            .expect("should read the file")
    };

    assert_eq!(read().await, None);
    assert!(write(None, b"first").await, "a new file should be written");
    assert!(
        !write(None, b"other").await,
        "a file should not be created twice"
    );
    let (_, version) = read().await.expect("the file should exist");
    assert!(
        write(Some(version.clone()), b"second").await,
        "an unchanged file should be replaced"
    );
    assert!(
        !write(Some(version), b"other").await,
        "a changed file should not be replaced"
    );
    let (bytes, _) = read().await.expect("the file should exist");
    assert_eq!(bytes, "second");
}
