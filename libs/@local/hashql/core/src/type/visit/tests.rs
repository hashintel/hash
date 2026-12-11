use core::ops::ControlFlow;

use super::{RecursiveVisitorGuard, Visitor, filter::Deep, walk_type};
use crate::{
    heap::Heap,
    r#type::{
        Type, TypeId,
        builder::{TypeBuilder, lazy},
        environment::Environment,
        kind::{PrimitiveType, TypeKind},
    },
};

/// Calls `visit` with every type that the guard lets a traversal reach.
struct Reached<'env, 'guard, 'heap, F> {
    env: &'env Environment<'heap>,
    guard: &'guard mut RecursiveVisitorGuard<'heap>,
    visit: &'guard mut F,
}

impl<'heap, F> Visitor<'heap> for Reached<'_, '_, 'heap, F>
where
    F: FnMut(Type<'heap>) -> ControlFlow<()>,
{
    type Filter = Deep;
    type Result = ControlFlow<()>;

    fn env(&self) -> &Environment<'heap> {
        self.env
    }

    fn visit_type(&mut self, r#type: Type<'heap>) -> Self::Result {
        self.guard.with(
            |guard, r#type| {
                (self.visit)(r#type)?;

                walk_type(
                    &mut Reached {
                        env: self.env,
                        guard,
                        visit: &mut *self.visit,
                    },
                    r#type,
                )
            },
            r#type,
        )
    }
}

fn traverse<'heap>(
    env: &Environment<'heap>,
    guard: &mut RecursiveVisitorGuard<'heap>,
    id: TypeId,
    mut visit: impl FnMut(Type<'heap>) -> ControlFlow<()>,
) -> ControlFlow<()> {
    Reached {
        env,
        guard,
        visit: &mut visit,
    }
    .visit_id(id)
}

fn count<'heap>(
    env: &Environment<'heap>,
    guard: &mut RecursiveVisitorGuard<'heap>,
    id: TypeId,
) -> usize {
    let mut reached = 0;
    let result = traverse(env, guard, id, |_| {
        reached += 1;
        ControlFlow::Continue(())
    });

    assert_eq!(result, ControlFlow::Continue(()));
    reached
}

fn stop_at_string(r#type: Type<'_>) -> ControlFlow<()> {
    if matches!(r#type.kind, TypeKind::Primitive(PrimitiveType::String)) {
        ControlFlow::Break(())
    } else {
        ControlFlow::Continue(())
    }
}

/// Every level of the struct holds the level below it in two fields.
///
/// The 16 levels and the integer under them are 17 types, which 2¹⁷ - 1 paths lead to.
#[test]
fn guard_shared_component() {
    let heap = Heap::new();
    let env = Environment::new(&heap);
    let builder = TypeBuilder::synthetic(&env);

    let mut tower = builder.integer();
    for _ in 0..16 {
        tower = builder.r#struct([("a", tower), ("b", tower)]);
    }

    assert_eq!(count(&env, &mut RecursiveVisitorGuard::new(), tower), 17);
}

#[test]
fn guard_recursive_type() {
    let heap = Heap::new();
    let env = Environment::new(&heap);
    let builder = TypeBuilder::synthetic(&env);

    let integer = builder.integer();
    // type A = (Integer, A)
    let recursive = builder.tuple(lazy(|id, _| [integer, id.value()]));

    assert_eq!(count(&env, &mut RecursiveVisitorGuard::new(), recursive), 2);
}

#[test]
fn guard_reuse_after_continue() {
    let heap = Heap::new();
    let env = Environment::new(&heap);
    let builder = TypeBuilder::synthetic(&env);

    let tuple = builder.tuple([builder.integer(), builder.string()]);
    let mut guard = RecursiveVisitorGuard::new();

    assert_eq!(count(&env, &mut guard, tuple), 3);
    assert_eq!(count(&env, &mut guard, tuple), 3);
}

#[test]
fn guard_reuse_after_break() {
    let heap = Heap::new();
    let env = Environment::new(&heap);
    let builder = TypeBuilder::synthetic(&env);

    let tuple = builder.tuple([builder.integer(), builder.string()]);
    let mut guard = RecursiveVisitorGuard::new();

    assert_eq!(
        traverse(&env, &mut guard, tuple, stop_at_string),
        ControlFlow::Break(())
    );
    // the first traversal reached the tuple and both of its fields before it broke
    assert_eq!(
        traverse(&env, &mut guard, tuple, stop_at_string),
        ControlFlow::Break(())
    );
}

#[test]
fn guard_pair_reached_twice() {
    let heap = Heap::new();
    let env = Environment::new(&heap);
    let builder = TypeBuilder::synthetic(&env);

    let integer = env.r#type(builder.integer());
    let string = env.r#type(builder.string());
    let mut guard = RecursiveVisitorGuard::new();

    let nested = guard.with_pair(
        |guard, lhs, rhs| guard.with_pair(|_, _, _| (), lhs, rhs),
        integer,
        string,
    );
    assert_eq!(nested, Some(None));

    // the traversal above has ended, and its pair is new to the next one
    assert_eq!(guard.with_pair(|_, _, _| (), integer, string), Some(()));
}
