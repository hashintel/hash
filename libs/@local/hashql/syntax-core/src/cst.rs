//! Borrowed concrete syntax tree views over Rowan green nodes.
//!
//! Each wrapper pairs a borrowed [`GreenNodeData`] or [`GreenTokenData`] with its byte offset from
//! the document start so traversal, lowering, and pointer resolution avoid red-tree allocation.

use core::{fmt, marker::PhantomData};

pub use rowan::{GreenNode, GreenNodeData, GreenToken, GreenTokenData, NodeOrToken};
use text_size::{TextRange, TextSize};

use crate::{Language, syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

/// Metadata connecting a marker type to a single node [`SyntaxKind`].
pub trait NodeKind<L>
where
    L: Language + ?Sized,
{
    /// Concrete node kind matched by [`SyntaxNode`].
    const KIND: L::Syntax;

    /// Type name emitted in [`fmt::Debug`] output for [`SyntaxNode`].
    const NAME: &'static str;
}

/// Metadata connecting a marker type to one or more token [`SyntaxKind`] variants.
pub trait TokenKind<L>
where
    L: Language + ?Sized,
{
    /// Type name emitted in [`fmt::Debug`] output for [`SyntaxToken`].
    const NAME: &'static str;

    /// Token kinds matched by [`SyntaxToken`].
    const SYNTAX_KINDS: SyntaxKindSet<L::Syntax>;
}

/// Borrowed Rowan green token paired with its byte offset from the document start.
pub struct SyntaxTokenData<'tree, L>
where
    L: ?Sized,
{
    data: &'tree GreenTokenData,
    offset: TextSize,
    _language: PhantomData<fn() -> L>,
}

impl<'tree, L> SyntaxTokenData<'tree, L>
where
    L: ?Sized,
{
    /// Pairs `data` with its starting byte `offset`.
    #[inline]
    #[must_use]
    pub const fn new(data: &'tree GreenTokenData, offset: TextSize) -> Self {
        Self {
            data,
            offset,
            _language: PhantomData,
        }
    }

    /// Returns the token's byte range from the document start.
    #[inline]
    #[must_use]
    pub fn text_range(self) -> TextRange {
        TextRange::at(self.offset, self.data.text_len())
    }

    /// Returns the token's byte offset from the document start.
    #[inline]
    #[must_use]
    pub const fn offset(self) -> TextSize {
        self.offset
    }

    /// Returns the exact source slice spanned by this token.
    #[inline]
    #[must_use]
    pub fn text(self) -> &'tree str {
        self.data.text()
    }

    /// Returns the underlying Rowan green token.
    #[inline]
    #[must_use]
    pub const fn green(self) -> &'tree GreenTokenData {
        self.data
    }
}

impl<L> SyntaxTokenData<'_, L>
where
    L: Language + ?Sized,
{
    /// Returns the typed [`SyntaxKind`] of this token.
    #[inline]
    #[must_use]
    pub fn kind(self) -> L::Syntax {
        L::Syntax::from_raw(self.data.kind())
    }
}

impl<L> fmt::Debug for SyntaxTokenData<'_, L>
where
    L: ?Sized,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("SyntaxTokenData")
            .field("data", &self.data)
            .field("offset", &self.offset)
            .finish()
    }
}

impl<L> Copy for SyntaxTokenData<'_, L> where L: ?Sized {}

impl<L> Clone for SyntaxTokenData<'_, L>
where
    L: ?Sized,
{
    fn clone(&self) -> Self {
        *self
    }
}

impl<L> PartialEq for SyntaxTokenData<'_, L>
where
    L: ?Sized,
{
    fn eq(&self, other: &Self) -> bool {
        self.data == other.data && self.offset == other.offset
    }
}

impl<L> Eq for SyntaxTokenData<'_, L> where L: ?Sized {}

/// Typed borrowed CST token view.
pub trait Token<'tree, L>: Copy
where
    L: Language + ?Sized,
{
    /// Syntax kinds accepted by [`Token::cast`].
    const SYNTAX_KINDS: SyntaxKindSet<L::Syntax>;

    /// Casts `syntax` into `Self` when its kind belongs to [`Token::SYNTAX_KINDS`].
    #[must_use]
    fn cast(syntax: SyntaxTokenData<'tree, L>) -> Option<Self>;

    /// Returns the underlying untyped token view.
    #[must_use]
    fn syntax(self) -> SyntaxTokenData<'tree, L>;

    /// Returns the token's byte range from the document start.
    #[inline]
    #[must_use]
    fn text_range(self) -> TextRange {
        self.syntax().text_range()
    }

    /// Returns the exact source slice spanned by this token.
    #[inline]
    #[must_use]
    fn text(self) -> &'tree str {
        self.syntax().text()
    }
}

/// Borrowed CST token constrained to the kinds named by [`TokenKind`] marker `K`.
pub struct SyntaxToken<'tree, L, K>
where
    L: ?Sized,
{
    data: &'tree GreenTokenData,
    offset: TextSize,
    _kind: PhantomData<fn() -> (K, L)>,
}

impl<'tree, L, K> SyntaxToken<'tree, L, K>
where
    L: Language + ?Sized,
    K: TokenKind<L>,
{
    /// Returns the underlying untyped token view.
    #[inline]
    #[must_use]
    pub const fn data(self) -> SyntaxTokenData<'tree, L> {
        SyntaxTokenData::new(self.data, self.offset)
    }
}

impl<'tree, L, K> Token<'tree, L> for SyntaxToken<'tree, L, K>
where
    L: Language + ?Sized,
    K: TokenKind<L>,
{
    const SYNTAX_KINDS: SyntaxKindSet<L::Syntax> = K::SYNTAX_KINDS;

    #[inline]
    fn cast(syntax: SyntaxTokenData<'tree, L>) -> Option<Self> {
        Self::SYNTAX_KINDS.contains(syntax.kind()).then_some(Self {
            data: syntax.data,
            offset: syntax.offset,
            _kind: PhantomData,
        })
    }

    #[inline]
    fn syntax(self) -> SyntaxTokenData<'tree, L> {
        SyntaxTokenData::new(self.data, self.offset)
    }
}

impl<L, K> fmt::Debug for SyntaxToken<'_, L, K>
where
    L: Language + ?Sized,
    K: TokenKind<L>,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct(K::NAME)
            .field("syntax", &SyntaxTokenData::<L>::new(self.data, self.offset))
            .finish()
    }
}

impl<L, K> Copy for SyntaxToken<'_, L, K> where L: ?Sized {}

impl<L, K> Clone for SyntaxToken<'_, L, K>
where
    L: ?Sized,
{
    fn clone(&self) -> Self {
        *self
    }
}

impl<L, K> PartialEq for SyntaxToken<'_, L, K>
where
    L: ?Sized,
{
    fn eq(&self, other: &Self) -> bool {
        self.data == other.data && self.offset == other.offset
    }
}

impl<L, K> Eq for SyntaxToken<'_, L, K> where L: ?Sized {}

/// Borrowed Rowan green node paired with its byte offset from the document start.
pub struct SyntaxNodeData<'tree, L>
where
    L: ?Sized,
{
    data: &'tree GreenNodeData,
    offset: TextSize,
    _language: PhantomData<fn() -> L>,
}

impl<'tree, L> SyntaxNodeData<'tree, L>
where
    L: ?Sized,
{
    /// Pairs `data` with its starting byte `offset`.
    #[inline]
    #[must_use]
    pub const fn new(data: &'tree GreenNodeData, offset: TextSize) -> Self {
        Self {
            data,
            offset,
            _language: PhantomData,
        }
    }

    /// Returns the node's byte offset from the document start.
    #[inline]
    #[must_use]
    pub const fn offset(self) -> TextSize {
        self.offset
    }

    /// Returns the node's byte range from the document start.
    #[inline]
    #[must_use]
    pub fn text_range(self) -> TextRange {
        TextRange::at(self.offset, self.data.text_len())
    }

    /// Returns the underlying Rowan green node.
    #[inline]
    #[must_use]
    pub const fn green(self) -> &'tree GreenNodeData {
        self.data
    }

    /// Iterates direct child nodes and tokens in source order with computed byte offsets.
    pub fn children_with_tokens(
        self,
    ) -> impl Iterator<Item = NodeOrToken<Self, SyntaxTokenData<'tree, L>>> + use<'tree, L> {
        let mut offset = self.offset;
        self.data.children().map(move |child| {
            let child_offset = offset;
            offset += child.text_len();
            match child {
                NodeOrToken::Node(node) => NodeOrToken::Node(Self::new(node, child_offset)),
                NodeOrToken::Token(token) => {
                    NodeOrToken::Token(SyntaxTokenData::new(token, child_offset))
                }
            }
        })
    }

    /// Iterates direct child nodes in source order.
    pub fn children(self) -> impl Iterator<Item = Self> + use<'tree, L> {
        self.children_with_tokens()
            .filter_map(NodeOrToken::into_node)
    }

    /// Iterates direct child tokens in source order.
    pub fn tokens(self) -> impl Iterator<Item = SyntaxTokenData<'tree, L>> + use<'tree, L> {
        self.children_with_tokens()
            .filter_map(NodeOrToken::into_token)
    }
}

impl<'tree, L> SyntaxNodeData<'tree, L>
where
    L: Language + ?Sized,
{
    /// Returns the typed [`SyntaxKind`] of this node.
    #[inline]
    #[must_use]
    pub fn kind(self) -> L::Syntax {
        L::Syntax::from_raw(self.data.kind())
    }

    /// Returns the first direct child node matching `N`.
    #[must_use]
    pub fn child_node<N>(self) -> Option<N>
    where
        N: Node<'tree, L>,
    {
        self.children().find_map(N::cast)
    }

    /// Iterates direct child nodes matching `N` in source order.
    pub fn child_nodes<N>(self) -> impl Iterator<Item = N> + use<'tree, L, N>
    where
        N: Node<'tree, L>,
    {
        self.children().filter_map(N::cast)
    }

    /// Returns the first direct child token matching `T`.
    #[must_use]
    pub fn first_token<T>(self) -> Option<T>
    where
        T: Token<'tree, L>,
    {
        self.tokens().find_map(T::cast)
    }
}

impl<L> fmt::Debug for SyntaxNodeData<'_, L>
where
    L: ?Sized,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("SyntaxNodeData")
            .field("data", &self.data)
            .field("offset", &self.offset)
            .finish()
    }
}

impl<L> Copy for SyntaxNodeData<'_, L> where L: ?Sized {}

impl<L> Clone for SyntaxNodeData<'_, L>
where
    L: ?Sized,
{
    fn clone(&self) -> Self {
        *self
    }
}

impl<L> PartialEq for SyntaxNodeData<'_, L>
where
    L: ?Sized,
{
    fn eq(&self, other: &Self) -> bool {
        self.data == other.data && self.offset == other.offset
    }
}

impl<L> Eq for SyntaxNodeData<'_, L> where L: ?Sized {}

/// Typed borrowed CST node view.
pub trait Node<'tree, L>: Copy
where
    L: Language + ?Sized,
{
    /// Syntax kinds accepted by [`Node::cast`].
    const SYNTAX_KINDS: SyntaxKindSet<L::Syntax>;

    /// Casts `syntax` into `Self` when its kind belongs to [`Node::SYNTAX_KINDS`].
    #[must_use]
    fn cast(syntax: SyntaxNodeData<'tree, L>) -> Option<Self>;

    /// Returns the underlying untyped node view.
    #[must_use]
    fn syntax(self) -> SyntaxNodeData<'tree, L>;

    /// Returns the underlying Rowan green node.
    #[inline]
    #[must_use]
    fn green(self) -> &'tree GreenNodeData {
        self.syntax().green()
    }

    /// Returns the node's byte offset from the document start.
    #[inline]
    #[must_use]
    fn offset(self) -> TextSize {
        self.syntax().offset()
    }

    /// Returns the node's byte range from the document start.
    #[inline]
    #[must_use]
    fn text_range(self) -> TextRange {
        self.syntax().text_range()
    }
}

/// Borrowed CST node constrained to the single kind named by [`NodeKind`] marker `K`.
pub struct SyntaxNode<'tree, L, K>
where
    L: ?Sized,
{
    data: &'tree GreenNodeData,
    offset: TextSize,
    _kind: PhantomData<fn() -> (K, L)>,
}

impl<'tree, L, K> SyntaxNode<'tree, L, K>
where
    L: Language + ?Sized,
    K: NodeKind<L>,
{
    /// Returns the underlying untyped node view.
    #[inline]
    #[must_use]
    pub const fn data(self) -> SyntaxNodeData<'tree, L> {
        SyntaxNodeData::new(self.data, self.offset)
    }
}

impl<'tree, L, K> Node<'tree, L> for SyntaxNode<'tree, L, K>
where
    L: Language + ?Sized,
    L::Syntax: const SyntaxKind,
    K: NodeKind<L>,
{
    const SYNTAX_KINDS: SyntaxKindSet<L::Syntax> = SyntaxKindSet::from_kind(K::KIND);

    #[inline]
    fn cast(syntax: SyntaxNodeData<'tree, L>) -> Option<Self> {
        Self::SYNTAX_KINDS.contains(syntax.kind()).then_some(Self {
            data: syntax.data,
            offset: syntax.offset,
            _kind: PhantomData,
        })
    }

    #[inline]
    fn syntax(self) -> SyntaxNodeData<'tree, L> {
        SyntaxNodeData::new(self.data, self.offset)
    }
}

impl<L, K> fmt::Debug for SyntaxNode<'_, L, K>
where
    L: Language + ?Sized,
    K: NodeKind<L>,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct(K::NAME)
            .field("syntax", &SyntaxNodeData::<L>::new(self.data, self.offset))
            .finish()
    }
}

impl<L, K> Copy for SyntaxNode<'_, L, K> where L: ?Sized {}

impl<L, K> Clone for SyntaxNode<'_, L, K>
where
    L: ?Sized,
{
    fn clone(&self) -> Self {
        *self
    }
}

impl<L, K> PartialEq for SyntaxNode<'_, L, K>
where
    L: ?Sized,
{
    fn eq(&self, other: &Self) -> bool {
        self.data == other.data && self.offset == other.offset
    }
}

impl<L, K> Eq for SyntaxNode<'_, L, K> where L: ?Sized {}

/// Associates an owned [`Document`](crate::parser::Document) root marker with its borrowed CST
/// item type and extraction rule.
pub trait TreeRoot<L>
where
    L: Language + ?Sized,
{
    /// Top-level CST item extracted from the document root.
    type Item<'tree>;

    /// Extracts the top-level item from the document root node.
    #[must_use]
    fn extract(root: SyntaxNodeData<'_, L>) -> Option<Self::Item<'_>>;
}

/// [`NodeKind`] marker for the document root node of [`TreeRoot`] `R`.
pub struct RootKind<R>(!, PhantomData<fn() -> R>);

impl<L, R> NodeKind<L> for RootKind<R>
where
    L: Language + ?Sized,
    R: TreeRoot<L>,
{
    const KIND: L::Syntax = L::Syntax::ROOT;
    const NAME: &'static str = "Root";
}

/// Borrowed document root CST node for [`TreeRoot`] `R`.
pub type Root<'tree, L, R> = SyntaxNode<'tree, L, RootKind<R>>;

impl<'tree, L, R> Root<'tree, L, R>
where
    L: Language + ?Sized,
    R: TreeRoot<L>,
{
    /// Wraps a Rowan root green node at byte offset `0`.
    ///
    /// Callers must ensure `green.kind()` equals `L::Syntax::ROOT`.
    #[inline]
    #[must_use]
    pub fn from_root(green: &'tree GreenNodeData) -> Self {
        debug_assert_eq!(L::Syntax::from_raw(green.kind()), L::Syntax::ROOT);

        Self {
            data: green,
            offset: TextSize::new(0),
            _kind: PhantomData,
        }
    }

    /// Extracts the top-level CST item from this document root.
    #[must_use]
    pub fn item(self) -> Option<R::Item<'tree>> {
        R::extract(self.data())
    }
}

/// Defines crate-local `SyntaxToken` and `SyntaxNode` wrappers anchored on `$language` so frontend
/// crates can attach inherent methods to `type MyNode<'tree> = SyntaxNode<'tree, kind::MyNode>`
/// aliases.
#[macro_export]
macro_rules! define_cst_wrappers {
    ($vis:vis, $language:ty) => {
        /// Borrowed CST token constrained to the kinds named by [`TokenKind`] marker `K`.
        ///
        /// [`TokenKind`]: $crate::cst::TokenKind
        $vis struct SyntaxToken<'tree, K> {
            data: $crate::cst::SyntaxTokenData<'tree, $language>,
            _kind: ::core::marker::PhantomData<fn() -> K>,
        }

        impl<'tree, K> SyntaxToken<'tree, K> {
            /// Returns the underlying untyped token view.
            #[inline]
            #[must_use]
            $vis const fn data(self) -> $crate::cst::SyntaxTokenData<'tree, $language> {
                self.data
            }
        }

        impl<'tree, K> $crate::cst::Token<'tree, $language> for SyntaxToken<'tree, K>
        where
            K: $crate::cst::TokenKind<$language>,
        {
            const SYNTAX_KINDS: $crate::SyntaxKindSet<<$language as $crate::Language>::Syntax> =
                K::SYNTAX_KINDS;

            #[inline]
            fn cast(syntax: $crate::cst::SyntaxTokenData<'tree, $language>) -> Option<Self> {
                Self::SYNTAX_KINDS.contains(syntax.kind()).then_some(Self {
                    data: syntax,
                    _kind: ::core::marker::PhantomData,
                })
            }

            #[inline]
            fn syntax(self) -> $crate::cst::SyntaxTokenData<'tree, $language> {
                self.data
            }
        }

        impl<K> ::core::fmt::Debug for SyntaxToken<'_, K>
        where
            K: $crate::cst::TokenKind<$language>,
        {
            fn fmt(&self, fmt: &mut ::core::fmt::Formatter<'_>) -> ::core::fmt::Result {
                fmt.debug_struct(K::NAME).field("syntax", &self.data).finish()
            }
        }

        impl<K> Copy for SyntaxToken<'_, K> {}

        impl<K> Clone for SyntaxToken<'_, K> {
            fn clone(&self) -> Self {
                *self
            }
        }

        impl<K> PartialEq for SyntaxToken<'_, K> {
            fn eq(&self, other: &Self) -> bool {
                self.data == other.data
            }
        }

        impl<K> Eq for SyntaxToken<'_, K> {}

        /// Borrowed CST node constrained to the single kind named by [`NodeKind`] marker `K`.
        ///
        /// [`NodeKind`]: $crate::cst::NodeKind
        $vis struct SyntaxNode<'tree, K> {
            data: $crate::cst::SyntaxNodeData<'tree, $language>,
            _kind: ::core::marker::PhantomData<fn() -> K>,
        }

        impl<'tree, K> SyntaxNode<'tree, K> {
            /// Returns the underlying untyped node view.
            #[inline]
            #[must_use]
            $vis const fn data(self) -> $crate::cst::SyntaxNodeData<'tree, $language> {
                self.data
            }
        }

        impl<'tree, K> $crate::cst::Node<'tree, $language> for SyntaxNode<'tree, K>
        where
            K: $crate::cst::NodeKind<$language>,
        {
            const SYNTAX_KINDS: $crate::SyntaxKindSet<<$language as $crate::Language>::Syntax> =
                $crate::SyntaxKindSet::from_kind(K::KIND);

            #[inline]
            fn cast(syntax: $crate::cst::SyntaxNodeData<'tree, $language>) -> Option<Self> {
                Self::SYNTAX_KINDS.contains(syntax.kind()).then_some(Self {
                    data: syntax,
                    _kind: ::core::marker::PhantomData,
                })
            }

            #[inline]
            fn syntax(self) -> $crate::cst::SyntaxNodeData<'tree, $language> {
                self.data
            }
        }

        impl<K> ::core::fmt::Debug for SyntaxNode<'_, K>
        where
            K: $crate::cst::NodeKind<$language>,
        {
            fn fmt(&self, fmt: &mut ::core::fmt::Formatter<'_>) -> ::core::fmt::Result {
                fmt.debug_struct(K::NAME).field("syntax", &self.data).finish()
            }
        }

        impl<K> Copy for SyntaxNode<'_, K> {}

        impl<K> Clone for SyntaxNode<'_, K> {
            fn clone(&self) -> Self {
                *self
            }
        }

        impl<K> PartialEq for SyntaxNode<'_, K> {
            fn eq(&self, other: &Self) -> bool {
                self.data == other.data
            }
        }

        impl<K> Eq for SyntaxNode<'_, K> {}
    };
}
