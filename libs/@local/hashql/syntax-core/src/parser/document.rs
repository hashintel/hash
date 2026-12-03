//! Owned lossless parse trees with stack-safe iterative dropping for deep trees.

use alloc::alloc::Global;
use core::{alloc::Allocator, fmt, marker::PhantomData, ptr};

use hashql_core::collections::fast_hash_map_in;
use rowan::{GreenNode, GreenNodeData, NodeOrToken};

use super::Language;
use crate::{cst, syntax_kind::SyntaxKind as _};

/// Nesting depth above which a [`Document`] or [`GreenTree`] switches to iterative topological
/// dropping so deeply nested Rowan trees cannot overflow small thread stacks in drop glue.
pub(crate) const ITERATIVE_DROP_THRESHOLD: u32 = 32;

/// Drops a deeply nested [`GreenNode`] DAG iteratively in topological order so drop glue never
/// recurses through child nodes.
///
/// `entries` stores every unique node in the DAG with its incoming parent-edge count. Dropping a
/// node only after dropping all of its parents guarantees that every child still holds a live
/// strong reference inside `entries`. `GreenNode`'s own `Drop` then decrements refcounts without
/// recursing.
pub fn drop_green_iteratively_in<A: Allocator>(root: GreenNode, alloc: &A) {
    let mut id_by_ptr = fast_hash_map_in::<*const GreenNodeData, usize, _>(alloc);
    let mut entries: Vec<(Option<GreenNode>, usize), _> = Vec::new_in(alloc);
    let mut discover: Vec<usize, _> = Vec::new_in(alloc);

    id_by_ptr.insert(ptr::from_ref::<GreenNodeData>(&*root), 0);
    entries.push((Some(root), 0));
    discover.push(0);

    while let Some(id) = discover.pop() {
        let Some(node) = entries[id].0.clone() else {
            continue;
        };

        for child in node.children() {
            let NodeOrToken::Node(child_node) = child else {
                continue;
            };
            let child_ptr = ptr::from_ref(child_node);
            if let Some(&child_id) = id_by_ptr.get(&child_ptr) {
                entries[child_id].1 += 1;
            } else {
                let child_id = entries.len();
                id_by_ptr.insert(child_ptr, child_id);
                entries.push((Some(child_node.to_owned()), 1));
                discover.push(child_id);
            }
        }
    }

    let mut ready: Vec<usize, _> = Vec::new_in(alloc);
    ready.push(0);
    while let Some(id) = ready.pop() {
        let Some(node) = entries[id].0.take() else {
            continue;
        };

        for child in node.children() {
            let NodeOrToken::Node(child_node) = child else {
                continue;
            };
            let child_id = id_by_ptr[&ptr::from_ref(child_node)];
            entries[child_id].1 -= 1;
            if entries[child_id].1 == 0 {
                ready.push(child_id);
            }
        }

        // Every child of `node` still holds its owned reference in `entries`. Dropping `node`
        // decrements child refcounts without recursing.
        drop(node);
    }
}

/// Owned Rowan green tree that drops deeply nested trees iteratively to avoid stack overflow.
///
/// Returned by [`Document::into_tree`] so downstream resolvers (such as pointer indices) retain
/// stack-safe dropping after discarding syntax errors.
#[derive(Debug)]
pub struct GreenTree {
    // Always `Some` until `Drop` or `into_green` releases it.
    tree: Option<GreenNode>,
    deep: bool,
}

impl GreenTree {
    /// Wraps `tree`, enabling iterative drop when `deep` is `true`.
    #[must_use]
    pub const fn new(tree: GreenNode, deep: bool) -> Self {
        Self {
            tree: Some(tree),
            deep,
        }
    }

    /// Borrows the underlying [`GreenNode`].
    #[must_use]
    pub fn green(&self) -> &GreenNode {
        self.tree
            .as_ref()
            .unwrap_or_else(|| unreachable!("GreenTree::tree is present until Drop"))
    }

    /// Extracts the raw [`GreenNode`], opting out of `GreenTree`'s iterative drop guard.
    #[must_use]
    pub fn into_green(mut self) -> GreenNode {
        self.tree
            .take()
            .unwrap_or_else(|| unreachable!("GreenTree::tree is present until Drop"))
    }
}

impl Drop for GreenTree {
    fn drop(&mut self) {
        if self.deep
            && let Some(tree) = self.tree.take()
        {
            drop_green_iteratively_in(tree, &Global);
        }
    }
}

/// Lossless Rowan parse tree whose root marker `R` selects the item from [`Document::tree`].
pub struct Document<L, R, A: Allocator>
where
    L: Language + ?Sized,
{
    // Always `Some` until `Drop`, `into_tree`, or `into_green` releases it.
    tree: Option<GreenNode>,
    errors: Vec<L::Error<A>, A>,
    deep: bool,
    _root: PhantomData<fn() -> R>,
}

impl<L, R, A: Allocator> Document<L, R, A>
where
    L: Language + ?Sized,
{
    /// Creates a document from a finished root `tree`, its collected `errors`, and whether the
    /// tree requires iterative dropping.
    #[must_use]
    pub fn new(tree: GreenNode, errors: Vec<L::Error<A>, A>, deep: bool) -> Self
    where
        R: cst::TreeRoot<L>,
    {
        debug_assert_eq!(L::Syntax::from_raw(tree.kind()), L::Syntax::ROOT);

        Self {
            tree: Some(tree),
            errors,
            deep,
            _root: PhantomData,
        }
    }

    /// Borrows the underlying root [`GreenNode`].
    #[must_use]
    pub fn green(&self) -> &GreenNode {
        self.tree
            .as_ref()
            .unwrap_or_else(|| unreachable!("Document::tree is present until Drop"))
    }

    /// Consumes the document and returns the owned [`GreenTree`], preserving stack-safe dropping.
    #[must_use]
    pub fn into_tree(mut self) -> GreenTree {
        let tree = self
            .tree
            .take()
            .unwrap_or_else(|| unreachable!("Document::tree is present until Drop"));
        GreenTree::new(tree, self.deep)
    }

    /// Consumes the document and returns the raw [`GreenNode`].
    #[must_use]
    pub fn into_green(mut self) -> GreenNode {
        self.tree
            .take()
            .unwrap_or_else(|| unreachable!("Document::tree is present until Drop"))
    }

    /// Returns all lexical and syntactic errors collected during parsing.
    #[must_use]
    pub const fn errors(&self) -> &[L::Error<A>] {
        self.errors.as_slice()
    }

    /// Reports whether parsing completed with zero errors.
    #[must_use]
    pub const fn is_valid(&self) -> bool {
        self.errors.is_empty()
    }
}

impl<L, R, A: Allocator> Document<L, R, A>
where
    L: Language + ?Sized,
    R: cst::TreeRoot<L>,
{
    /// Returns a borrowed typed root view over the green tree.
    #[inline]
    #[must_use]
    pub fn tree(&self) -> cst::Root<'_, L, R> {
        cst::Root::from_root(self.green())
    }
}

impl<L, R, A: Allocator> Drop for Document<L, R, A>
where
    L: Language + ?Sized,
{
    fn drop(&mut self) {
        if self.deep
            && let Some(tree) = self.tree.take()
        {
            drop_green_iteratively_in(tree, self.errors.allocator());
        }
    }
}

impl<L, R, A: Allocator> fmt::Debug for Document<L, R, A>
where
    L: Language + ?Sized,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("Document")
            .field("tree", &self.tree)
            .field("error_count", &self.errors.len())
            .field("deep", &self.deep)
            .finish()
    }
}
