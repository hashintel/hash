use core::{
    ops::Range,
    sync::atomic::{AtomicUsize, Ordering},
};

use async_trait::async_trait;
use futures_util::stream::{self, BoxStream, StreamExt as _};
use object_store::{
    CopyOptions, Error, GetOptions, GetResult, ListResult, MultipartUpload, ObjectMeta,
    ObjectStore, PutMultipartOptions, PutOptions, PutPayload, PutResult, Result, memory::InMemory,
    path::Path,
};
use tokio::task;

/// Which accesses to a [`FaultyStore`] fail, counted from 0.
#[derive(Debug, Clone, Default)]
pub(crate) struct Fault {
    pub accesses: Range<usize>,
    /// The access takes effect, and only its answer is lost.
    pub answer_lost: bool,
}

/// An in-memory store that fails some accesses.
///
/// It yields before each access, so that callers that run at the same time take turns.
#[derive(Debug, Default, derive_more::Display)]
#[display("FaultyStore")]
pub(crate) struct FaultyStore {
    inner: InMemory,
    fault: Fault,
    accesses: AtomicUsize,
}

impl FaultyStore {
    pub(crate) fn new(fault: Fault) -> Self {
        Self {
            fault,
            ..Self::default()
        }
    }

    /// Whether an access failed.
    pub(crate) fn has_failed(&self) -> bool {
        self.accesses.load(Ordering::Relaxed) > self.fault.accesses.start
    }

    async fn access<T>(&self, access: impl Future<Output = Result<T>>) -> Result<T> {
        let number = self.accesses.fetch_add(1, Ordering::Relaxed);
        task::yield_now().await;
        if !self.fault.accesses.contains(&number) {
            return access.await;
        }
        if self.fault.answer_lost {
            let _lost = access.await;
        }
        Err(Error::Generic {
            store: "FaultyStore",
            source: "the store is not available".into(),
        })
    }
}

#[async_trait]
impl ObjectStore for FaultyStore {
    async fn put_opts(
        &self,
        location: &Path,
        payload: PutPayload,
        opts: PutOptions,
    ) -> Result<PutResult> {
        self.access(self.inner.put_opts(location, payload, opts))
            .await
    }

    async fn get_opts(&self, location: &Path, options: GetOptions) -> Result<GetResult> {
        self.access(self.inner.get_opts(location, options)).await
    }

    async fn put_multipart_opts(
        &self,
        _: &Path,
        _: PutMultipartOptions,
    ) -> Result<Box<dyn MultipartUpload>> {
        unimplemented!()
    }

    fn delete_stream(
        &self,
        _: BoxStream<'static, Result<Path>>,
    ) -> BoxStream<'static, Result<Path>> {
        unimplemented!()
    }

    fn list(&self, prefix: Option<&Path>) -> BoxStream<'static, Result<ObjectMeta>> {
        let number = self.accesses.fetch_add(1, Ordering::Relaxed);
        if self.fault.accesses.contains(&number) {
            return stream::once(async {
                Err(Error::NotImplemented {
                    operation: "list".to_owned(),
                    implementer: "FaultyStore".to_owned(),
                })
            })
            .boxed();
        }
        self.inner.list(prefix)
    }

    async fn list_with_delimiter(&self, _: Option<&Path>) -> Result<ListResult> {
        unimplemented!()
    }

    async fn copy_opts(&self, _: &Path, _: &Path, _: CopyOptions) -> Result<()> {
        unimplemented!()
    }
}
