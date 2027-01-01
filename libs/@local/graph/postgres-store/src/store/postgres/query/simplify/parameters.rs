use crate::store::postgres::query::{
    Expression, ParameterIndex, SelectStatement, Statement, Visitor, VisitorMut,
};

/// Parameters still referenced after a [`ParameterCompactor`] pass.
///
/// Pass the original bound values to [`Self::retain`] to keep only the ones the compacted statement
/// still references, in their new `$1..=$n` order.
pub struct RetainedParameters(Vec<ParameterIndex>);

impl RetainedParameters {
    /// Filters `parameters` to the values still referenced after compaction.
    ///
    /// `parameters` must yield the values bound before compaction in their original `$1..=$m`
    /// order. Retained values come out in the same relative order, matching the compacted `$1..=$n`
    /// placeholders.
    pub fn retain<T>(&self, parameters: impl IntoIterator<Item = T>) -> impl Iterator<Item = T> {
        // `self.0` is strictly ascending, matching `1_usize..` in a single forward pass.
        let mut retained = self.0.iter().peekable();

        parameters
            .into_iter()
            .zip(1_usize..)
            .filter_map(move |(parameter, index)| {
                retained
                    .next_if(|next| next.as_usize() == index)
                    .map(|_| parameter)
            })
    }
}

/// Visitor that collects the index of every parameter it reaches.
#[derive(Default)]
struct ReferencedParameters(Vec<ParameterIndex>);

impl ReferencedParameters {
    fn into_retained(self) -> RetainedParameters {
        let Self(mut indices) = self;

        indices.sort_unstable();
        indices.dedup();

        RetainedParameters(indices)
    }
}

impl<'ast> Visitor<'ast> for ReferencedParameters {
    type Result = Result<(), !>;

    fn visit_parameter(&mut self, &index: &'ast ParameterIndex) -> Self::Result {
        self.0.push(index);

        Ok(())
    }
}

/// Visitor that maps each parameter index to its 1-based position in the sorted retained slice.
struct RenumberParameters<'retained>(&'retained [ParameterIndex]);

impl VisitorMut for RenumberParameters<'_> {
    type Result = Result<(), !>;

    fn visit_parameter(&mut self, index: &mut ParameterIndex) -> Self::Result {
        let Ok(position) = self.0.binary_search(index) else {
            unreachable!("the retained parameters should include every referenced parameter")
        };

        *index = ParameterIndex::MIN.plus(position);

        Ok(())
    }
}

/// Renumbers referenced parameters in place to `$1..=$n`, keeping their order.
///
/// When a [`Simplifier`] rewrite removes an operand, it can eliminate the last reference to a
/// parameter and leave gaps in the placeholder numbering. Postgres rejects any unreferenced `$n`
/// below the highest placeholder whose type it cannot infer, and the caller would otherwise still
/// bind the dropped value.
///
/// Every `compact_*` method renumbers the remaining parameters in place and returns
/// [`RetainedParameters`] to filter the original bound values with [`RetainedParameters::retain`].
///
/// # Example
///
/// ```rust
/// use hash_graph_postgres_store::store::postgres::query::{
///     Constant, Expression, ExpressionNullability, ParameterCompactor, ParameterIndex,
///     PostgresType, Simplifier, SimplifierMode, Transpile as _,
/// };
///
/// let parameter = |index| {
///     Expression::parameter(
///         ParameterIndex::new(index).expect("non-zero"),
///         PostgresType::Int4,
///         ExpressionNullability::NonNull,
///     )
/// };
/// let expression = Expression::all(vec![
///     Expression::any(vec![
///         Constant::Boolean(true).into(),
///         parameter(1).equal(Constant::U32(1)),
///     ]),
///     parameter(2).equal(Constant::U32(2)),
/// ]);
///
/// let mut simplified = Simplifier::new(SimplifierMode::Strict).simplify_expression(expression);
/// assert_eq!(simplified.transpile_to_string(), "($2::int4) = 2");
///
/// let retained = ParameterCompactor::compact_expression(&mut simplified);
/// assert_eq!(simplified.transpile_to_string(), "($1::int4) = 2");
/// assert_eq!(
///     retained.retain(["first", "second"]).collect::<Vec<_>>(),
///     ["second"]
/// );
/// ```
///
/// [`Simplifier`]: super::Simplifier
pub struct ParameterCompactor;

// Postgres errors on a `$n` whose type it cannot infer, which includes every placeholder below the
// highest one that the statement does not reference.
// - https://www.postgresql.org/docs/current/sql-prepare.html
impl ParameterCompactor {
    /// Compacts the parameters of every expression in `statement`.
    #[must_use]
    pub fn compact_statement(statement: &mut Statement) -> RetainedParameters {
        let mut referenced = ReferencedParameters::default();
        let Ok(()) = referenced.visit_statement(statement);
        let retained = referenced.into_retained();
        let Ok(()) = RenumberParameters(&retained.0).visit_statement(statement);

        retained
    }

    /// Compacts the parameters of every expression in `statement`.
    #[must_use]
    pub fn compact_select_statement(statement: &mut SelectStatement) -> RetainedParameters {
        let mut referenced = ReferencedParameters::default();
        let Ok(()) = referenced.visit_select_statement(statement);
        let retained = referenced.into_retained();
        let Ok(()) = RenumberParameters(&retained.0).visit_select_statement(statement);

        retained
    }

    /// Compacts the parameters of `expression`.
    #[must_use]
    pub fn compact_expression(expression: &mut Expression) -> RetainedParameters {
        let mut referenced = ReferencedParameters::default();
        let Ok(()) = referenced.visit_expression(expression);
        let retained = referenced.into_retained();
        let Ok(()) = RenumberParameters(&retained.0).visit_expression(expression);

        retained
    }
}
