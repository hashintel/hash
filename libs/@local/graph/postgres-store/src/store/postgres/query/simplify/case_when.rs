use super::{
    Simplifier,
    analysis::{are_complementary, is_computed_unselected},
    common_type::CommonType,
    connective::Connective,
};
use crate::store::postgres::query::{
    Constant, Expression, ExpressionFallibility, ExpressionKind, ExpressionNullability,
    ExpressionVolatility, SimplifierMode,
};

/// Working representation of a `CASE` expression during simplification.
///
/// An omitted `ELSE` and an untyped `ELSE NULL` are equivalent. Both are stored as `None` in
/// [`Self::else_result`].
pub(super) struct Case {
    simplifier: Simplifier,
    arms: Vec<(Expression, Expression)>,
    else_result: Option<Expression>,
}

impl Case {
    pub(super) fn new(
        simplifier: Simplifier,
        arms: Vec<(Expression, Expression)>,
        else_result: Option<Expression>,
    ) -> Self {
        let mut case = Self {
            simplifier,
            arms,
            else_result: None,
        };

        if let Some(else_result) = else_result {
            case.replace_else(else_result);
        }

        case
    }

    fn replace_else(&mut self, result: Expression) {
        // a typed `NULL` (such as `NULL::int8`) takes part in the result type and stays.
        if result.as_constant() == Some(&Constant::Null) {
            self.else_result = None;
            return;
        }

        self.else_result = Some(result);
    }

    fn results(&self) -> impl Iterator<Item = &Expression> + Clone {
        self.arms
            .iter()
            .map(|(_, result)| result)
            .chain(&self.else_result)
    }

    fn result_type(&self) -> CommonType {
        CommonType::of(self.results())
    }

    /// Reports whether `rest` or the `ELSE` branch holds an operand Postgres computes unselected.
    fn computes_rest(&self, rest: &[(Expression, Expression)]) -> bool {
        rest.iter()
            .flat_map(|(condition, result)| [condition, result])
            .chain(&self.else_result)
            .any(is_computed_unselected)
    }

    /// Reports whether dropping `result` preserves the common type given `earlier`.
    fn resolves_without<'this>(
        &self,
        result_type: &CommonType,
        earlier: impl IntoIterator<Item = &'this Expression, IntoIter: Clone>,
        result: &'this Expression,
    ) -> bool {
        // Postgres resolves the type from the results in order, `ELSE` first. the candidate starts
        // at the first typed result and only widens to a type it converts to implicitly, never
        // back. a type already seen on an earlier result cannot move it again.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        !result_type.is_undetermined()
            || (result_type.restates(result) && self.simplifier.resolves(earlier, [result]))
    }

    /// Reports whether replacing `ELSE` and `rest` with `result` preserves the common type.
    fn resolves_as_else(
        &self,
        result_type: &CommonType,
        result: &Expression,
        rest: &[(Expression, Expression)],
    ) -> bool {
        if !result_type.is_undetermined() {
            return true;
        }

        let arms = self.arms.iter().map(|(_, result)| result);
        let kept = core::iter::once(result).chain(arms.clone());
        let dropped = rest
            .iter()
            .map(|(_, result)| result)
            .chain(&self.else_result);

        // `result` moves ahead of every other result, and the first typed result sets the initial
        // candidate type.
        let previous = (self.else_result.iter().chain(arms).chain([result]))
            .find(|result| !result.is_sql_unknown());
        let first = kept.clone().find(|result| !result.is_sql_unknown());
        let keeps_first = match (previous, first) {
            (None, _) => true,
            (Some(previous), Some(first)) => CommonType::resolves([previous], [first]),
            (Some(_), None) => false,
        };

        let restates = dropped.clone().all(|dropped| result_type.restates(dropped));

        restates
            && match self.simplifier.mode() {
                SimplifierMode::Strict => keeps_first && CommonType::resolves(kept, dropped),
                SimplifierMode::Aggressive => CommonType::retains(kept, dropped),
            }
    }

    /// Reports whether flattening a nested `ELSE CASE` preserves the common type.
    fn resolves_flattened(
        &self,
        arms: &[(Expression, Expression)],
        else_result: Option<&Expression>,
    ) -> bool {
        // the nested `CASE` resolves its own type first as the outer `ELSE`; once flattened, its
        // arms resolve after ours instead.
        self.simplifier.mode() == SimplifierMode::Aggressive
            || self.arms.iter().all(|(_, result)| result.is_sql_unknown())
            || else_result.is_some_and(|else_result| {
                !else_result.is_sql_unknown()
                    && CommonType::resolves([else_result], arms.iter().map(|(_, result)| result))
            })
    }

    /// Flattens nested `CASE` expressions in the `ELSE` branch into this `CASE`.
    ///
    /// ```sql
    /// CASE
    ///   WHEN a THEN x
    ///   ELSE CASE
    ///     WHEN b THEN y
    ///     ELSE z
    ///   END
    /// END
    /// -- =>
    /// CASE
    ///   WHEN a THEN x
    ///   WHEN b THEN y
    ///   ELSE z
    /// END
    /// ```
    fn flatten_else(&mut self) {
        let is_undetermined = self.result_type().is_undetermined();

        while let Some(else_result) = self.else_result.take() {
            match else_result.into_ungrouped() {
                Expression {
                    kind:
                        ExpressionKind::CaseWhen {
                            conditions,
                            else_result,
                        },
                    ..
                } if !is_undetermined
                    || self.resolves_flattened(&conditions, else_result.as_deref()) =>
                {
                    self.arms.extend(conditions);
                    self.else_result = else_result.map(|boxed| *boxed);
                }
                else_result => {
                    self.replace_else(else_result);
                    break;
                }
            }
        }
    }

    /// Drops unreachable arms and merges adjacent arms that share the same result.
    ///
    /// ```sql
    /// -- Drop arms that can never match (FALSE, NULL, or duplicate deterministic c):
    /// CASE
    ///   WHEN FALSE THEN x
    ///   WHEN NULL THEN x
    ///   WHEN c THEN a
    ///   WHEN c THEN b
    /// END
    /// -- =>
    /// CASE
    ///   WHEN c THEN a
    /// END
    ///
    /// -- Turn an always-matching arm (TRUE, or NOT c after non-null deterministic c) into ELSE:
    /// CASE
    ///   WHEN c THEN x
    ///   WHEN NOT c THEN y
    ///   WHEN d THEN z
    /// END
    /// -- =>
    /// CASE
    ///   WHEN c THEN x
    ///   ELSE y
    /// END
    ///
    /// -- Merge adjacent arms with the same deterministic result (error-free b):
    /// CASE
    ///   WHEN a THEN x
    ///   WHEN b THEN x
    /// END
    /// -- =>
    /// CASE
    ///   WHEN a OR b THEN x
    /// END
    /// ```
    fn prune_arms(&mut self, result_type: &CommonType) {
        let mut arms = core::mem::take(&mut self.arms).into_iter();
        let mut seen: Vec<Expression> = Vec::with_capacity(arms.len().saturating_sub(1));

        while let Some((condition, result)) = arms.next() {
            let (condition, result) = (condition.into_ungrouped(), result.into_ungrouped());

            // every typed result counts as kept in `Aggressive` mode, as a later arm is itself
            // dropped only while another typed result stays.
            let is_droppable = match self.simplifier.mode() {
                SimplifierMode::Strict => {
                    self.resolves_without(result_type, self.results(), &result)
                }
                SimplifierMode::Aggressive => {
                    let later = arms.as_slice().iter().map(|(_, result)| result);

                    self.resolves_without(result_type, self.results().chain(later), &result)
                }
            };

            // CASE WHEN FALSE THEN x ... => CASE ...
            // CASE WHEN NULL THEN x ... => CASE ...
            if (condition.as_constant() == Some(&Constant::Boolean(false))
                || condition.is_null_constant())
                && is_droppable
            {
                continue;
            }

            // CASE ... WHEN TRUE THEN x ... END => CASE ... ELSE x END
            // CASE WHEN c THEN x WHEN NOT c THEN y ... END => CASE WHEN c THEN x ELSE y END
            // for a non-null `c`, reaching the second arm means `c` is `FALSE` and `NOT c` is
            // always `TRUE`.
            // Postgres prunes what follows a constant `TRUE` itself. any other arm that is never
            // reached still has its aggregates computed.
            let is_true = condition.as_constant() == Some(&Constant::Boolean(true));
            let is_always_taken = is_true
                || (!self.computes_rest(arms.as_slice())
                    && seen.iter().any(|earlier| {
                        earlier.info.nullability == ExpressionNullability::NonNull
                            && earlier.info.volatility != ExpressionVolatility::Volatile
                            && are_complementary(earlier, &condition)
                    }));

            if is_always_taken && self.resolves_as_else(result_type, &result, arms.as_slice()) {
                self.replace_else(result);
                return;
            }

            // CASE WHEN c THEN x WHEN c THEN y ... => CASE WHEN c THEN x ...
            if condition.info.volatility != ExpressionVolatility::Volatile
                && seen.contains(&condition)
                && is_droppable
                && !is_computed_unselected(&result)
            {
                continue;
            }

            if !arms.as_slice().is_empty()
                && condition.info.volatility != ExpressionVolatility::Volatile
            {
                seen.push(condition.clone());
            }

            // CASE WHEN a THEN x WHEN b THEN x ... => CASE WHEN a OR b THEN x ...
            // `b` now runs on rows where it was skipped before and must be error-free.
            let merges_previous = matches!(
                self.arms.last(),
                Some((_, previous_result)) if *previous_result == result
            ) && result.info.volatility != ExpressionVolatility::Volatile
                && condition.info.fallible == ExpressionFallibility::Infallible;

            if merges_previous && let Some((previous_condition, previous_result)) = self.arms.pop()
            {
                let either =
                    Connective::Or.reduce(self.simplifier, [previous_condition, condition]);

                // if `either` folds to `TRUE`, this arm always wins and becomes the `ELSE` branch.
                if either.as_constant() == Some(&Constant::Boolean(true))
                    && !self.computes_rest(arms.as_slice())
                    && self.resolves_as_else(result_type, &result, arms.as_slice())
                {
                    self.replace_else(result);
                    return;
                }

                self.arms.push((either, previous_result));
                continue;
            }

            self.arms.push((condition, result));
        }
    }

    /// Drops trailing arms whose result matches the `ELSE` branch.
    ///
    /// ```sql
    /// -- Drop trailing arms matching ELSE (removable b):
    /// CASE
    ///   WHEN a THEN x
    ///   WHEN b THEN y
    ///   ELSE y
    /// END
    /// -- =>
    /// CASE
    ///   WHEN a THEN x
    ///   ELSE y
    /// END
    ///
    /// -- Drop redundant typed ELSE NULL when a surviving arm pins the same type:
    /// CASE
    ///   WHEN a THEN x::t
    ///   ELSE NULL::t
    /// END
    /// -- =>
    /// CASE
    ///   WHEN a THEN x::t
    /// END
    /// ```
    ///
    /// Each dropped condition is no longer evaluated and must be removable.
    fn prune_trailing_arms(&mut self, result_type: &CommonType) {
        while let Some(((condition, result), earlier)) = self.arms.split_last() {
            let is_else_result = self.else_result.as_ref() == Some(result)
                || (result.is_null_constant()
                    && self
                        .else_result
                        .as_ref()
                        .is_none_or(Expression::is_null_constant));
            let earlier = self
                .else_result
                .iter()
                .chain(earlier.iter().map(|(_, result)| result));

            if !is_else_result
                || !self.simplifier.is_removable(condition)
                || !self.resolves_without(result_type, earlier, result)
            {
                break;
            }

            self.arms.pop();
        }

        // `ELSE NULL::<type>` only pins the type; drop it if a remaining arm already has that type.
        if let Some(else_result) = &self.else_result
            && else_result.is_null_constant()
        {
            let mut results = self.arms.iter().map(|(_, result)| result);
            let pins_type = |result: &Expression| result.info.r#type == else_result.info.r#type;

            let is_pinned = if result_type.is_undetermined() {
                // the next typed result becomes the candidate type in its place.
                let next = results.find(|result| !result.is_sql_unknown());

                match self.simplifier.mode() {
                    SimplifierMode::Strict => next.is_some_and(pins_type),
                    SimplifierMode::Aggressive => next.is_some(),
                }
            } else {
                results.any(pins_type)
            };

            if is_pinned {
                self.else_result = None;
            }
        }
    }

    /// Rewrites a boolean-only `CASE` into an equivalent boolean expression.
    ///
    /// ```sql
    /// CASE
    ///   WHEN c THEN TRUE
    ///   ELSE FALSE
    /// END
    /// -- => c                   (non-null c)
    /// -- => COALESCE(c, FALSE)  (nullable c)
    ///
    /// CASE
    ///   WHEN c THEN FALSE
    ///   ELSE TRUE
    /// END
    /// -- => NOT c               (non-null c)
    ///
    /// CASE
    ///   WHEN c THEN TRUE
    ///   WHEN NOT c THEN FALSE
    /// END
    /// -- => c                   (deterministic c)
    ///
    /// CASE
    ///   WHEN c THEN FALSE
    ///   WHEN NOT c THEN TRUE
    /// END
    /// -- => NOT c               (deterministic c)
    /// ```
    fn take_boolean(&mut self) -> Option<Expression> {
        if let [(condition, then_result)] = self.arms.as_slice()
            && let Some(else_result) = &self.else_result
            && let (Some(&Constant::Boolean(then_value)), Some(&Constant::Boolean(else_value))) =
                (then_result.as_constant(), else_result.as_constant())
            && then_value != else_value
        {
            let is_non_null = condition.info.nullability == ExpressionNullability::NonNull;

            if !then_value && !is_non_null {
                return None;
            }

            let Some((condition, _)) = self.arms.pop() else {
                unreachable!("checked single arm above");
            };

            let result = match (then_value, is_non_null) {
                // CASE WHEN c THEN TRUE ELSE FALSE END => c, for a non-null c
                (true, true) => Simplifier::ensure_bool(condition),
                // CASE WHEN c THEN TRUE ELSE FALSE END => COALESCE(c, FALSE)
                (true, false) => self
                    .simplifier
                    .simplify_coalesce(condition, Expression::from(Constant::Boolean(false))),
                // CASE WHEN c THEN FALSE ELSE TRUE END => NOT c, for a non-null c
                (false, true) => self.simplifier.simplify_not(condition),
                (false, false) => unreachable!("checked above"),
            };

            return Some(result);
        }

        // CASE WHEN c THEN TRUE WHEN NOT c THEN FALSE END => c
        // CASE WHEN c THEN FALSE WHEN NOT c THEN TRUE END => NOT c
        // when `c` is `NULL`, neither arm matches, yielding `NULL` just like `c` and `NOT c`.
        if let [
            (first_condition, first_result),
            (second_condition, second_result),
        ] = self.arms.as_slice()
            && self.else_result.is_none()
            && first_condition.info.volatility != ExpressionVolatility::Volatile
            && are_complementary(first_condition, second_condition)
            && let (Some(&Constant::Boolean(first_value)), Some(&Constant::Boolean(second_value))) =
                (first_result.as_constant(), second_result.as_constant())
            && first_value != second_value
        {
            let (first_condition, _) = self.arms.swap_remove(0);

            let result = if first_value {
                Simplifier::ensure_bool(first_condition)
            } else {
                self.simplifier.simplify_not(first_condition)
            };

            return Some(result);
        }

        None
    }

    /// Rewrites this `CASE` into its simplest equivalent [`Expression`].
    ///
    /// ```sql
    /// CASE
    ///   ELSE x
    /// END
    /// -- => x
    ///
    /// -- Error-free b:
    /// CASE
    ///   WHEN a THEN CASE
    ///     WHEN b THEN x
    ///   END
    /// END
    /// -- =>
    /// CASE
    ///   WHEN a AND b THEN x
    /// END
    /// ```
    ///
    /// `enclosing` carries the common type of any outer `CASE` whose sole result was this one.
    pub(super) fn simplify(mut self, enclosing: CommonType) -> Expression {
        self.flatten_else();

        let result_type = self.result_type().within(enclosing);

        // no cast restores an undetermined result type; a result is only dropped while the
        // remaining results still resolve it.
        self.prune_arms(&result_type);
        self.prune_trailing_arms(&result_type);

        // CASE ELSE x END => x
        if self.arms.is_empty() {
            let else_result = self.else_result.unwrap_or_else(|| Constant::Null.into());

            return result_type.coerce(else_result, self.simplifier.mode());
        }

        // CASE WHEN a THEN CASE WHEN b THEN x END END => CASE WHEN a AND b THEN x END
        // `b` now runs even when `a` is `FALSE` or `NULL` and must be error-free.
        let flattens_nested = self.else_result.is_none()
            && matches!(
                self.arms.as_slice(),
                [(
                    _,
                    Expression {
                        kind: ExpressionKind::CaseWhen {
                            conditions,
                            else_result: None,
                        },
                        ..
                    },
                )] if matches!(
                    conditions.as_slice(),
                    [(inner_condition, _)]
                        if inner_condition.info.fallible == ExpressionFallibility::Infallible
                )
            );

        if flattens_nested
            && let Some((outer_condition, outer_result)) = self.arms.pop()
            && let ExpressionKind::CaseWhen {
                conditions: mut inner_arms,
                else_result: None,
            } = outer_result.kind
            && let Some((inner_condition, inner_result)) = inner_arms.pop()
        {
            let condition =
                Connective::And.reduce(self.simplifier, [outer_condition, inner_condition]);
            self.arms.push((condition, inner_result));

            return self.simplify(result_type);
        }

        if let Some(boolean) = self.take_boolean() {
            return boolean;
        }

        // the branch that determined the result type was dropped; cast the first surviving arm,
        // and restate its collation on the first result that takes one.
        if self.result_type() != result_type {
            let mode = self.simplifier.mode();
            let collated = self
                .results()
                .position(|result| result.info.r#type.is_collatable())
                .or_else(|| {
                    self.results()
                        .position(|result| result_type.is_collatable(result, mode))
                });

            let results = self
                .arms
                .iter_mut()
                .map(|(_, result)| result)
                .chain(&mut self.else_result);

            for (index, result) in results.enumerate() {
                if index != 0 && Some(index) != collated {
                    continue;
                }

                let mut rewritten = core::mem::replace(result, Constant::Null.into());

                if index == 0 {
                    rewritten = result_type.cast(rewritten);
                }

                if Some(index) == collated {
                    rewritten = result_type.collate(rewritten, mode);
                }

                *result = rewritten;
            }
        }

        Expression::case_when(self.arms, self.else_result)
    }
}
