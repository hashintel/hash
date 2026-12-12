use super::{
    Simplifier,
    analysis::{are_complementary, is_deterministic, is_total},
    common_type::CommonType,
    connective::Connective,
};
use crate::store::postgres::query::{Constant, Expression, ExpressionKind, ExpressionNullability};

/// The arms and the `ELSE` result of a `CASE` expression while it is simplified.
///
/// An absent `ELSE` and an `ELSE NULL` without a cast are the same expression, and
/// [`Self::else_result`] is `None` for both.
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
        if result.is_null_constant() {
            self.else_result = None;
            return;
        }

        self.else_result = Some(result);
    }

    fn result_type(&self) -> CommonType {
        CommonType::of(
            self.arms
                .iter()
                .map(|(_, result)| result)
                .chain(&self.else_result),
        )
    }

    /// Moves the arms of a `CASE` in the `ELSE` position into this one.
    ///
    /// ```sql
    /// CASE WHEN a THEN x ELSE CASE WHEN b THEN y ELSE z END END
    /// => CASE WHEN a THEN x WHEN b THEN y ELSE z END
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

    /// Removes the arms that are never taken and merges neighbours with the same result.
    fn prune_arms(&mut self) {
        let arms = core::mem::take(&mut self.arms);
        let mut seen: Vec<Expression> = Vec::with_capacity(arms.len());

        for (condition, result) in arms {
            let (condition, result) = (condition.into_ungrouped(), result.into_ungrouped());

            // CASE WHEN FALSE THEN x ... => CASE ...
            // CASE WHEN NULL THEN x ... => CASE ...
            if condition.as_constant() == Some(&Constant::Boolean(false))
                || condition.is_null_constant()
            {
                continue;
            }

            // CASE ... WHEN TRUE THEN x ... END => CASE ... ELSE x END
            // CASE WHEN c THEN x WHEN NOT c THEN y ... END => CASE WHEN c THEN x ELSE y END
            //
            // the second is for a non-null `c`: past the first arm `c` is `FALSE`, and `NOT c` is
            // `TRUE`.
            let is_always_taken = condition.as_constant() == Some(&Constant::Boolean(true))
                || seen.iter().any(|earlier| {
                    earlier.info.nullability == ExpressionNullability::NonNull
                        && is_deterministic(earlier)
                        && are_complementary(earlier, &condition)
                });

            if is_always_taken {
                self.replace_else(result);
                return;
            }

            // CASE WHEN c THEN x WHEN c THEN y ... => CASE WHEN c THEN x ...
            if is_deterministic(&condition) && seen.contains(&condition) {
                continue;
            }

            seen.push(condition.clone());

            // CASE WHEN a THEN x WHEN b THEN x ... => CASE WHEN a OR b THEN x ...
            //
            // `b` is now evaluated for rows it was not evaluated for, and has to be error-free.
            if let Some((previous_condition, previous_result)) = self.arms.last_mut()
                && *previous_result == result
                && is_deterministic(&result)
                && is_total(&condition)
            {
                let either = Connective::Or.reduce([previous_condition.clone(), condition]);

                // in the case that `either` is always true, the `CASE` expression is total over
                // it's value set, and can be simplified to `ELSE result`, removing the condition
                // wholesale.
                if either.as_constant() == Some(&Constant::Boolean(true)) {
                    self.arms.pop();

                    self.replace_else(result);
                    return;
                }

                *previous_condition = either;
                continue;
            }

            self.arms.push((condition, result));
        }
    }

    /// Removes the last arms while their result is that of the `ELSE`.
    ///
    /// ```sql
    /// CASE WHEN a THEN x WHEN b THEN y ELSE y END => CASE WHEN a THEN x ELSE y END
    /// ```
    ///
    /// The condition is no longer evaluated and has to be error-free.
    fn prune_trailing_arms(&mut self) {
        while let Some((condition, result)) = self.arms.last() {
            let is_else_result = self.else_result.as_ref() == Some(result)
                || (result.is_null_constant()
                    && self
                        .else_result
                        .as_ref()
                        .is_none_or(Expression::is_null_constant));

            if !is_else_result || !is_total(condition) {
                break;
            }

            self.arms.pop();
        }

        // `ELSE NULL::<type>` only states the type, and an arm with a result of that type states
        // it as well.
        if let Some(else_result) = &self.else_result
            && else_result.is_null_constant()
            && self
                .arms
                .iter()
                .any(|(_, result)| result.info.r#type == else_result.info.r#type)
        {
            self.else_result = None;
        }
    }

    /// Returns the boolean expression this `CASE` is equivalent to, if it only selects between
    /// `TRUE` and `FALSE`.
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
        //
        // a `NULL` condition takes neither arm and the `CASE` is `NULL`, as `c` and `NOT c` are.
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

    /// Builds the simplest expression equivalent to this `CASE`.
    ///
    /// `enclosing` is the type of a `CASE` this one was the only result of, and the result keeps
    /// the type the two resolve to.
    pub(super) fn simplify(mut self, enclosing: CommonType) -> Expression {
        self.flatten_else();

        let result_type = self.result_type().within(enclosing);

        self.prune_arms();
        self.prune_trailing_arms();

        // CASE ELSE x END => x
        if self.arms.is_empty() {
            let else_result = self.else_result.unwrap_or_else(|| Constant::Null.into());

            return result_type.coerce(else_result);
        }

        // CASE WHEN a THEN CASE WHEN b THEN x END END => CASE WHEN a AND b THEN x END
        //
        // `b` is now evaluated for rows where `a` does not hold, and has to be error-free.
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

        // the branch that decided the type is gone, and the first result takes its place.
        if self.result_type() != result_type
            && let Some((_, first_result)) = self.arms.first_mut()
        {
            *first_result = result_type.coerce(first_result.clone());
        }

        Expression::case_when(self.arms, self.else_result)
    }
}
