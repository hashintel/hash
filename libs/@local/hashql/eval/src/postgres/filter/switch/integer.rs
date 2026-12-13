use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, ExpressionKind, ExpressionNullability, PostgresType,
};

use super::{super::continuation::ContinuationTree, fold_boolean};
use crate::postgres::{
    SIMPLIFIER,
    coerce::{BitwiseNumeric, Coerce as _, IntegralNumeric},
    types::IntegerType,
};

/// Partition of compiled integer [`SwitchInt`] arms into pure-return predicates vs general trees.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
enum IntegerSwitchArms {
    AllReturns {
        arms: Vec<(u128, Expression)>,
        else_filter: Option<Expression>,
    },
    General {
        arms: Vec<(u128, ContinuationTree)>,
        else_branch: Option<ContinuationTree>,
    },
}

impl IntegerSwitchArms {
    fn classify(
        values: &[u128],
        branches: Vec<ContinuationTree>,
        else_branch: Option<ContinuationTree>,
    ) -> Self {
        let mut return_arms = Vec::with_capacity(branches.len());
        let mut iter = values.iter().copied().zip(branches);

        for (value, branch) in &mut iter {
            match branch {
                ContinuationTree::Return { filter } => return_arms.push((value, filter)),
                other @ (ContinuationTree::IslandExit { .. }
                | ContinuationTree::Null
                | ContinuationTree::Switch { .. }) => {
                    let mut general_arms: Vec<(u128, ContinuationTree)> = return_arms
                        .into_iter()
                        .map(|(arm_value, filter)| (arm_value, ContinuationTree::Return { filter }))
                        .collect();
                    general_arms.push((value, other));
                    general_arms.extend(iter);

                    return Self::General {
                        arms: general_arms,
                        else_branch,
                    };
                }
            }
        }

        match else_branch {
            None => Self::AllReturns {
                arms: return_arms,
                else_filter: None,
            },
            Some(ContinuationTree::Return { filter }) => Self::AllReturns {
                arms: return_arms,
                else_filter: Some(filter),
            },
            Some(other) => Self::General {
                arms: return_arms
                    .into_iter()
                    .map(|(value, filter)| (value, ContinuationTree::Return { filter }))
                    .collect(),
                else_branch: Some(other),
            },
        }
    }
}

/// Multi-way integer [`SwitchInt`] lowering state.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct IntegerSwitch<'targets> {
    pub discriminant: Expression,
    pub discriminant_kind: Option<IntegerType>,
    pub values: &'targets [u128],
    pub branches: Vec<ContinuationTree>,
    pub else_branch: Option<ContinuationTree>,
}

impl IntegerSwitch<'_> {
    fn coerce_discriminant(&mut self) {
        let discriminant = core::mem::replace(
            &mut self.discriminant,
            Expression::from(query::Constant::Null),
        );
        let discriminant = SIMPLIFIER.rewrite_expression(discriminant);
        let discriminant =
            if let Some(&query::Constant::Boolean(value)) = discriminant.as_constant() {
                Expression::from(query::Constant::U32(u32::from(value)))
            } else {
                discriminant
            };

        let discriminant = match discriminant.info.r#type.to_postgres_type() {
            Some(PostgresType::Int4 | PostgresType::Int8) => discriminant,
            Some(PostgresType::Numeric)
                if matches!(
                    discriminant.ungrouped().kind,
                    ExpressionKind::Constant(
                        query::Constant::U32(_)
                            | query::Constant::I128(_)
                            | query::Constant::U128(_)
                    )
                ) =>
            {
                discriminant
            }
            Some(PostgresType::Bool) => BitwiseNumeric::coerce(discriminant).into_expression(),
            Some(PostgresType::JsonB) if self.discriminant_kind != Some(IntegerType::Integer) => {
                BitwiseNumeric::coerce(discriminant).into_expression()
            }
            Some(_) | None => IntegralNumeric::coerce(discriminant).into_expression(),
        };
        self.discriminant = SIMPLIFIER.rewrite_expression(discriminant);
    }

    pub(super) fn lower(mut self) -> ContinuationTree {
        self.coerce_discriminant();
        let Self {
            discriminant,
            discriminant_kind: _,
            values,
            branches,
            else_branch,
        } = self;

        if discriminant.is_null_constant() {
            return ContinuationTree::reject();
        }

        let constant_value = match discriminant.as_constant() {
            Some(&query::Constant::U32(value)) => Some(i128::from(value)),
            Some(&query::Constant::I128(value)) => Some(value),
            Some(&query::Constant::U128(value)) => match i128::try_from(value) {
                Ok(signed) => Some(signed),
                Err(_) => return else_branch.unwrap_or_else(ContinuationTree::reject),
            },
            _ => None,
        };
        if let Some(constant) = constant_value {
            for (&value, branch) in values.iter().zip(branches) {
                if value.cast_signed() == constant {
                    return branch;
                }
            }

            return else_branch.unwrap_or_else(ContinuationTree::reject);
        }

        let is_nullable = discriminant.info.nullability != ExpressionNullability::NonNull;

        match IntegerSwitchArms::classify(values, branches, else_branch) {
            IntegerSwitchArms::AllReturns { arms, else_filter } => {
                let mut conditions = Vec::with_capacity(arms.len() + usize::from(is_nullable));
                if is_nullable {
                    conditions.push((
                        discriminant.clone().grouped().is_null(),
                        Expression::from(query::Constant::Boolean(false)),
                    ));
                }

                for (value, filter) in arms {
                    let condition = discriminant
                        .clone()
                        .grouped()
                        .equal(Expression::from(query::Constant::I128(value.cast_signed())));
                    conditions.push((condition, fold_boolean(filter)));
                }

                let else_expression = else_filter.map_or_else(
                    || Expression::from(query::Constant::Boolean(false)),
                    fold_boolean,
                );

                ContinuationTree::Return {
                    filter: Expression::case_when(conditions, Some(else_expression)),
                }
            }
            IntegerSwitchArms::General { arms, else_branch } => {
                let mut conditions = Vec::with_capacity(arms.len() + usize::from(is_nullable));
                if is_nullable {
                    conditions.push((
                        discriminant.clone().grouped().is_null(),
                        ContinuationTree::reject(),
                    ));
                }

                for (value, branch) in arms {
                    let condition = discriminant
                        .clone()
                        .grouped()
                        .equal(Expression::from(query::Constant::I128(value.cast_signed())));
                    conditions.push((condition, branch));
                }

                ContinuationTree::Switch {
                    conditions,
                    else_branch: Some(Box::new(
                        else_branch.unwrap_or_else(ContinuationTree::reject),
                    )),
                }
            }
        }
    }
}
