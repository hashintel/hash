//! Owned lossless parse trees with stack-safe iterative dropping for deep trees.

use alloc::alloc::Global;
use core::{alloc::Allocator, fmt, marker::PhantomData, mem::ManuallyDrop, ptr};

use hashql_core::collections::fast_hash_set_in;
use rowan::{GreenNode, GreenNodeData, NodeOrToken};

use super::Language;
use crate::{cst, syntax_kind::SyntaxKind as _};

/// Nesting depth above which a [`Document`] or [`GreenTree`] switches to iterative topological
/// dropping so deeply nested Rowan trees cannot overflow small thread stacks in drop glue.
pub(crate) const ITERATIVE_DROP_THRESHOLD: u32 = 32;

// Upper bound on child count scanned before consulting the visited set so small token-only leaf
// nodes stay out of the hash set while per-edge work on shared leaves remains O(1).
const SMALL_LEAF_CHECK_LIMIT: usize = 4;

#[derive(Copy, Clone)]
#[repr(transparent)]
struct ChildIndex(usize);

impl ChildIndex {
    const ZERO: Self = Self(0);

    #[inline]
    const fn get(self) -> usize {
        self.0
    }

    #[inline]
    const fn advance(&mut self) {
        self.0 += 1;
    }
}

struct TraversalFrame {
    node: GreenNode,
    next_child: ChildIndex,
}

#[inline]
fn first_node_child(node: &GreenNodeData) -> Option<ChildIndex> {
    node.children()
        .position(|child| matches!(child, NodeOrToken::Node(_)))
        .map(ChildIndex)
}

/// Drops a deeply nested [`GreenNode`] DAG iteratively without recursive drop glue.
///
/// Traverses the acyclic green-node graph in iterative depth-first post-order, placing every
/// non-leaf parent after all of its non-leaf children. Popping the post-order stack in reverse
/// drops each parent while every non-leaf child still holds a live strong reference. [`GreenNode`]
/// drop glue then decrements child reference counts without recursing. Token-only leaf nodes are
/// skipped because dropping them from their last parent recurses at most one level into leaf
/// tokens.
pub fn drop_green_iteratively_in<A: Allocator>(root: GreenNode, alloc: &A) {
    let mut visited = fast_hash_set_in::<*const GreenNodeData, _>(alloc);
    let mut stack: Vec<TraversalFrame, _> = Vec::new_in(alloc);
    let mut postorder: Vec<GreenNode, _> = Vec::new_in(alloc);

    visited.insert(&raw const *root);
    stack.push(TraversalFrame {
        node: root,
        next_child: ChildIndex::ZERO,
    });

    while let Some(TraversalFrame { node, next_child }) = stack.last_mut() {
        let mut children = node.children();
        let mut next = children.nth(next_child.get());
        let mut pushed = None;

        while let Some(child) = next {
            next_child.advance();

            if let NodeOrToken::Node(child_node) = child {
                let child_ptr = &raw const *child_node;
                let first_child = if child_node.children().len() <= SMALL_LEAF_CHECK_LIMIT {
                    first_node_child(child_node).filter(|_| visited.insert(child_ptr))
                } else if visited.insert(child_ptr) {
                    first_node_child(child_node)
                } else {
                    None
                };

                if let Some(first_child) = first_child {
                    pushed = Some(TraversalFrame {
                        node: child_node.to_owned(),
                        next_child: first_child,
                    });
                    break;
                }
            }

            next = children.next();
        }

        match pushed {
            Some(frame) => stack.push(frame),
            None => {
                if let Some(done) = stack.pop() {
                    postorder.push(done.node);
                }
            }
        }
    }

    drop(visited);
    drop(stack);

    while let Some(node) = postorder.pop() {
        drop(node);
    }
}

/// Owned Rowan green tree that drops deeply nested trees iteratively to avoid stack overflow.
///
/// Returned by [`Document::into_tree`] so downstream resolvers (such as pointer indices) retain
/// stack-safe dropping after discarding syntax errors.
pub struct GreenTree {
    tree: ManuallyDrop<GreenNode>,
    deep: bool,
}

impl GreenTree {
    /// Wraps `tree`, enabling iterative drop when `deep` is `true`.
    #[must_use]
    pub const fn new(tree: GreenNode, deep: bool) -> Self {
        Self {
            tree: ManuallyDrop::new(tree),
            deep,
        }
    }

    /// Borrows the underlying [`GreenNode`].
    #[must_use]
    pub const fn green(&self) -> &GreenNode {
        &self.tree
    }

    /// Extracts the raw [`GreenNode`], opting out of `GreenTree`'s iterative drop guard.
    #[expect(
        unsafe_code,
        reason = "moves `ManuallyDrop<GreenNode>` out while suppressing `GreenTree::drop`"
    )]
    #[must_use]
    pub const fn into_green(self) -> GreenNode {
        let mut this = ManuallyDrop::new(self);
        // SAFETY: `ManuallyDrop` suppresses `GreenTree::drop`. `this.tree` is initialized and
        // moved out once, and `deep` has no drop glue.
        unsafe { ManuallyDrop::take(&mut this.tree) }
    }
}

impl Drop for GreenTree {
    #[expect(
        unsafe_code,
        reason = "releases `ManuallyDrop<GreenNode>` once during drop"
    )]
    fn drop(&mut self) {
        if self.deep {
            // SAFETY: `Drop::drop` runs once and `self.tree` is never accessed again.
            let tree = unsafe { ManuallyDrop::take(&mut self.tree) };
            drop_green_iteratively_in(tree, &Global);
        } else {
            // SAFETY: `Drop::drop` runs once and `self.tree` is never accessed again.
            unsafe {
                ManuallyDrop::drop(&mut self.tree);
            }
        }
    }
}

impl fmt::Debug for GreenTree {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("GreenTree")
            .field("tree", self.green())
            .field("deep", &self.deep)
            .finish()
    }
}

/// Lossless Rowan parse tree whose root marker `R` selects the item from [`Document::tree`].
pub struct Document<L, R, A: Allocator>
where
    L: Language + ?Sized,
{
    tree: ManuallyDrop<GreenNode>,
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
            tree: ManuallyDrop::new(tree),
            errors,
            deep,
            _root: PhantomData,
        }
    }

    /// Borrows the underlying root [`GreenNode`].
    #[must_use]
    pub const fn green(&self) -> &GreenNode {
        &self.tree
    }

    /// Consumes the document and returns the owned [`GreenTree`], preserving stack-safe dropping.
    #[must_use]
    pub fn into_tree(self) -> GreenTree {
        let (tree, errors, deep) = self.into_parts();
        let tree = GreenTree::new(tree, deep);
        drop(errors);
        tree
    }

    /// Consumes the document and returns the raw [`GreenNode`].
    #[must_use]
    pub fn into_green(self) -> GreenNode {
        let (tree, errors, _) = self.into_parts();
        drop(errors);
        tree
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

    #[expect(
        unsafe_code,
        reason = "moves owned fields out of `Document` while suppressing `Document::drop`"
    )]
    const fn into_parts(self) -> (GreenNode, Vec<L::Error<A>, A>, bool) {
        let mut this = ManuallyDrop::new(self);
        let &mut Self {
            ref mut tree,
            ref mut errors,
            deep,
            _root: PhantomData,
        } = &mut *this;

        // SAFETY: `ManuallyDrop` suppresses `Document::drop` and field drops. Every field is
        // matched exhaustively and moved out once.
        unsafe { (ManuallyDrop::take(tree), ptr::read(errors), deep) }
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
    #[expect(
        unsafe_code,
        reason = "releases `ManuallyDrop<GreenNode>` once during drop"
    )]
    fn drop(&mut self) {
        if self.deep {
            // SAFETY: `Drop::drop` runs once and `self.tree` is never accessed again.
            let tree = unsafe { ManuallyDrop::take(&mut self.tree) };
            drop_green_iteratively_in(tree, self.errors.allocator());
        } else {
            // SAFETY: `Drop::drop` runs once and `self.tree` is never accessed again.
            unsafe {
                ManuallyDrop::drop(&mut self.tree);
            }
        }
    }
}

impl<L, R, A: Allocator> fmt::Debug for Document<L, R, A>
where
    L: Language + ?Sized,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("Document")
            .field("tree", self.green())
            .field("error_count", &self.errors.len())
            .field("deep", &self.deep)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use alloc::alloc::Global;
    use core::iter;
    use std::thread;

    use rowan::{GreenNode, GreenToken, NodeOrToken, SyntaxKind};

    use super::{GreenTree, drop_green_iteratively_in};

    fn build_shared_dag(depth: usize) -> GreenNode {
        // Empty token text keeps `TextSize` from overflowing `u32` across exponential DAG paths.
        let token = GreenToken::new(SyntaxKind(2), "");
        let large_leaf = GreenNode::new(
            SyntaxKind(10),
            iter::repeat_n(NodeOrToken::Token(token.clone()), 32),
        );
        let small_leaf = GreenNode::new(
            SyntaxKind(11),
            [NodeOrToken::Token(token.clone()), NodeOrToken::Token(token)],
        );

        let mut prev_two = large_leaf.clone();
        let mut prev_one = GreenNode::new(
            SyntaxKind(1),
            [
                NodeOrToken::Node(large_leaf.clone()),
                NodeOrToken::Node(small_leaf.clone()),
            ],
        );

        for _ in 0..depth {
            let next = GreenNode::new(
                SyntaxKind(1),
                [
                    NodeOrToken::Node(small_leaf.clone()),
                    NodeOrToken::Node(prev_one.clone()),
                    NodeOrToken::Node(prev_one.clone()),
                    NodeOrToken::Node(prev_two),
                    NodeOrToken::Node(large_leaf.clone()),
                ],
            );
            prev_two = prev_one;
            prev_one = next;
        }

        prev_one
    }

    #[test]
    fn shared_dag_iterative_drop_on_small_stack() {
        let dag = build_shared_dag(4_000);
        let tree = GreenTree::new(build_shared_dag(4_000), true);

        let handle = thread::Builder::new()
            .stack_size(128 * 1024)
            .spawn(move || {
                drop_green_iteratively_in(dag, &Global);
                drop(tree);
            })
            .expect("thread spawn should succeed");

        handle
            .join()
            .expect("shared DAG drop should not overflow stack");
    }
}
