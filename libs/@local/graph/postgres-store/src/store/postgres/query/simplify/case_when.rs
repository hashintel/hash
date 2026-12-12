use super::{
    Simplifier,
    analysis::{are_complementary, is_deterministic, is_removable, is_total},
    common_type::CommonType,
    connective::Connective,
};
use crate::store::postgres::query::{Constant, Expression, ExpressionKind, ExpressionNullability};

/// Working representation of a `CASE` expression during simplification.
///
/// An omitted `ELSE` and an untyped `ELSE NULL` are equivalent. Both are stored as `None` in
/// [`Self::else_result`].
pub(super) struct Case {
    arms: Vec<(Expression, Expression)>,
    else_result: Option<Expression>,
}

impl Case {
    pub(super) fn new(
        arms: Vec<(Expression, Expression)>,
        else_result: Option<Expression>,
    ) -> Self {
        let mut case = Self {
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
        while let Some(else_result) = self.else_result.take() {
            match else_result.into_ungrouped() {
                Expression {
                    kind:
                        ExpressionKind::CaseWhen {
                            conditions,
                            else_result,
                        },
                    ..
                } => {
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
    ///
    /// Pushes the result expression of each eliminated arm or `ELSE` branch onto `dropped`.
    fn prune_arms(&mut self, dropped: &mut Vec<Expression>) {
        let mut arms = core::mem::take(&mut self.arms).into_iter();
        let mut seen: Vec<Expression> = Vec::with_capacity(arms.len());

        while let Some((condition, result)) = arms.next() {
            let (condition, result) = (condition.into_ungrouped(), result.into_ungrouped());

            // CASE WHEN FALSE THEN x ... => CASE ...
            // CASE WHEN NULL THEN x ... => CASE ...
            if condition.as_constant() == Some(&Constant::Boolean(false))
                || condition.is_null_constant()
            {
                dropped.push(result);
                continue;
            }

            // CASE ... WHEN TRUE THEN x ... END => CASE ... ELSE x END
            // CASE WHEN c THEN x WHEN NOT c THEN y ... END => CASE WHEN c THEN x ELSE y END
            // for a non-null `c`, reaching the second arm means `c` is `FALSE` and `NOT c` is
            // always `TRUE`.
            let is_always_taken = condition.as_constant() == Some(&Constant::Boolean(true))
                || seen.iter().any(|earlier| {
                    earlier.info.nullability == ExpressionNullability::NonNull
                        && is_deterministic(earlier)
                        && are_complementary(earlier, &condition)
                });

            if is_always_taken {
                dropped.extend(arms.map(|(_, result)| result));
                dropped.extend(self.else_result.take());

                self.replace_else(result);
                return;
            }

            // CASE WHEN c THEN x WHEN c THEN y ... => CASE WHEN c THEN x ...
            if is_deterministic(&condition) && seen.contains(&condition) {
                dropped.push(result);
                continue;
            }

            seen.push(condition.clone());

            // CASE WHEN a THEN x WHEN b THEN x ... => CASE WHEN a OR b THEN x ...
            // `b` now runs on rows where it was skipped before and must be error-free.
            if let Some((previous_condition, previous_result)) = self.arms.last_mut()
                && *previous_result == result
                && is_deterministic(&result)
                && is_total(&condition)
            {
                let either = Connective::Or.reduce([previous_condition.clone(), condition]);

                // if `either` folds to `TRUE`, this arm always wins and becomes the `ELSE` branch.
                if either.as_constant() == Some(&Constant::Boolean(true)) {
                    self.arms.pop();

                    dropped.extend(arms.map(|(_, result)| result));
                    dropped.extend(self.else_result.take());

                    self.replace_else(result);
                    return;
                }

                *previous_condition = either;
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
    /// Each dropped condition is no longer evaluated and must be removable. Pushes eliminated
    /// result expressions onto `dropped`.
    fn prune_trailing_arms(&mut self, dropped: &mut Vec<Expression>) {
        while let Some((condition, result)) = self.arms.last() {
            let is_else_result = self.else_result.as_ref() == Some(result)
                || (result.is_null_constant()
                    && self
                        .else_result
                        .as_ref()
                        .is_none_or(Expression::is_null_constant));

            if !is_else_result || !is_removable(condition) {
                break;
            }

            dropped.extend(self.arms.pop().map(|(_, result)| result));
        }

        // `ELSE NULL::<type>` only pins the type; drop it if a remaining arm already has that type.
        if let Some(else_result) = &self.else_result
            && else_result.is_null_constant()
            && self
                .arms
                .iter()
                .any(|(_, result)| result.info.r#type == else_result.info.r#type)
        {
            dropped.extend(self.else_result.take());
        }
    }

    /// Re-inserts each `dropped` result needed to preserve an undetermined common type.
    ///
    /// Wraps each unresolved result in a leading `WHEN FALSE` arm so Postgres still includes its
    /// type when resolving the `CASE` without ever evaluating it:
    ///
    /// ```sql
    /// -- x of unknown type:
    /// CASE
    ///   WHEN TRUE THEN x
    ///   ELSE 1
    /// END
    /// -- =>
    /// CASE
    ///   WHEN FALSE THEN 1
    ///   ELSE x
    /// END
    /// ```
    fn keep_unresolved(&mut self, dropped: impl IntoIterator<Item = Expression>) {
        let mut kept = 0;

        for result in dropped {
            if CommonType::resolves(self.results(), [&result]) {
                continue;
            }

            // the result of a `WHEN FALSE` arm takes part in the common type and is never
            // evaluated.
            // - https://www.postgresql.org/docs/current/typeconv-union-case.html
            // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-CASE
            self.arms
                .insert(kept, (Constant::Boolean(false).into(), result));
            kept += 1;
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
    fn as_boolean(&self) -> Option<Expression> {
        if let [(condition, then_result)] = self.arms.as_slice()
            && let Some(else_result) = &self.else_result
            && let (Some(&Constant::Boolean(then_value)), Some(&Constant::Boolean(else_value))) =
                (then_result.as_constant(), else_result.as_constant())
            && then_value != else_value
        {
            let is_non_null = condition.info.nullability == ExpressionNullability::NonNull;

            return match (then_value, is_non_null) {
                // CASE WHEN c THEN TRUE ELSE FALSE END => c, for a non-null c
                (true, true) => Some(Simplifier::ensure_bool(condition.clone())),
                // CASE WHEN c THEN TRUE ELSE FALSE END => COALESCE(c, FALSE)
                (true, false) => Some(Simplifier::simplify_coalesce(
                    condition.clone(),
                    Constant::Boolean(false).into(),
                )),
                // CASE WHEN c THEN FALSE ELSE TRUE END => NOT c, for a non-null c
                (false, true) => Some(Simplifier::simplify_not(condition.clone())),
                (false, false) => None,
            };
        }

        // CASE WHEN c THEN TRUE WHEN NOT c THEN FALSE END => c
        // CASE WHEN c THEN FALSE WHEN NOT c THEN TRUE END => NOT c
        // when `c` is `NULL`, neither arm matches, yielding `NULL` just like `c` and `NOT c`.
        if let [
            (first_condition, first_result),
            (second_condition, second_result),
        ] = self.arms.as_slice()
            && self.else_result.is_none()
            && is_deterministic(first_condition)
            && are_complementary(first_condition, second_condition)
            && let (Some(&Constant::Boolean(first_value)), Some(&Constant::Boolean(second_value))) =
                (first_result.as_constant(), second_result.as_constant())
            && first_value != second_value
        {
            return Some(if first_value {
                Simplifier::ensure_bool(first_condition.clone())
            } else {
                Simplifier::simplify_not(first_condition.clone())
            });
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

        let mut dropped = Vec::new();
        self.prune_arms(&mut dropped);
        self.prune_trailing_arms(&mut dropped);

        // no cast restores an undetermined result type; the remaining results must resolve it.
        if result_type.is_undetermined() {
            self.keep_unresolved(dropped);
        }

        // CASE ELSE x END => x
        if self.arms.is_empty() {
            let else_result = self.else_result.unwrap_or_else(|| Constant::Null.into());

            return result_type.coerce(else_result);
        }

        // CASE WHEN a THEN CASE WHEN b THEN x END END => CASE WHEN a AND b THEN x END
        // `b` now runs even when `a` is `FALSE` or `NULL` and must be error-free.
        if self.else_result.is_none()
            && let [(outer_condition, outer_result)] = self.arms.as_slice()
            && let ExpressionKind::CaseWhen {
                conditions: inner_arms,
                else_result: None,
            } = &outer_result.kind
            && let [(inner_condition, inner_result)] = inner_arms.as_slice()
            && is_total(inner_condition)
        {
            let condition =
                Connective::And.reduce([outer_condition.clone(), inner_condition.clone()]);

            return Self::new(vec![(condition, inner_result.clone())], None).simplify(result_type);
        }

        if let Some(boolean) = self.as_boolean() {
            return boolean;
        }

        // the branch that determined the result type was dropped; cast the first surviving arm.
        if self.result_type() != result_type
            && let Some((_, first_result)) = self.arms.first_mut()
        {
            *first_result = result_type.coerce(first_result.clone());
        }

        Expression::case_when(self.arms, self.else_result)
    }
}
