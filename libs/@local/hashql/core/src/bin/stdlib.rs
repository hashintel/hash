//! Writes the standard library's modules and the prelude to stdout as JSON.
//!
//! The TypeScript SDK generates its module declarations from this output. Each line is one record,
//! either a module with its path and its items, or an import of the prelude with the name it binds
//! and the module, type or value it names. The type of a value item is a tree. A generic argument,
//! a reference to it and a substitution for it name the argument by `id`, because two generics in
//! one type can both call their argument `T`.
#![feature(core_io)]

use core::io;
use std::io::Write;

use hashql_core::{
    heap::Heap,
    id::Id as _,
    module::{
        Module, ModuleRegistry, Universe,
        import::ImportReference,
        item::{IntrinsicItem, Item, ItemKind},
        locals::TypeDef,
        namespace::ModuleNamespace,
    },
    symbol::Symbol,
    r#type::{
        TypeId,
        environment::Environment,
        kind::{GenericArgument, IntrinsicType, PrimitiveType, TypeKind},
    },
};

struct Writer<W> {
    out: W,
}

impl<W: Write> Writer<W> {
    fn string(&mut self, value: &str) -> io::Result<()> {
        self.out.write_all(b"\"")?;

        for char in value.chars() {
            match char {
                '"' => self.out.write_all(b"\\\"")?,
                '\\' => self.out.write_all(b"\\\\")?,
                char if char.is_control() => {
                    write!(self.out, "\\u{:04x}", u32::from(char))?;
                }
                _ => self
                    .out
                    .write_all(char.encode_utf8(&mut [0; 4]).as_bytes())?,
            }
        }

        self.out.write_all(b"\"")?;
        Ok(())
    }

    fn list<T>(
        &mut self,
        items: impl IntoIterator<Item = T>,
        mut each: impl FnMut(&mut Self, T) -> io::Result<()>,
    ) -> io::Result<()> {
        self.out.write_all(b"[")?;

        for (index, item) in items.into_iter().enumerate() {
            if index > 0 {
                self.out.write_all(b",")?;
            }

            each(self, item)?;
        }

        self.out.write_all(b"]")?;
        Ok(())
    }
}

impl<W> io::Write for Writer<W>
where
    W: io::Write,
{
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.out.write(buf)
    }

    fn write_all(&mut self, buf: &[u8]) -> std::io::Result<()> {
        self.out.write_all(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.out.flush()
    }
}

struct Dump<'env, 'heap> {
    env: &'env Environment<'heap>,
    registry: &'env ModuleRegistry<'heap>,
    /// The generic arguments in scope, innermost last.
    scope: Vec<GenericArgument<'heap>>,
    /// The types being written, which a recursive type meets again.
    stack: Vec<TypeId>,
}

impl<'heap> Dump<'_, 'heap> {
    fn types<W>(&mut self, writer: &mut Writer<W>, ids: &[TypeId]) -> io::Result<()>
    where
        W: Write,
    {
        writer.list(ids, |writer, &id| self.r#type(writer, id))
    }

    #[expect(clippy::too_many_lines, reason = "one arm for each kind of type")]
    fn r#type<W>(&mut self, writer: &mut Writer<W>, id: TypeId) -> io::Result<()>
    where
        W: Write,
    {
        if self.stack.contains(&id) {
            write!(writer, r#"{{"kind":"recursive"}}"#)?;
            return Ok(());
        }

        self.stack.push(id);

        match *self.env.r#type(id).kind {
            TypeKind::Primitive(primitive) => {
                let name = match primitive {
                    PrimitiveType::Number => "Number",
                    PrimitiveType::Integer => "Integer",
                    PrimitiveType::String => "String",
                    PrimitiveType::Null => "Null",
                    PrimitiveType::Boolean => "Boolean",
                };

                write!(writer, r#"{{"kind":"primitive","name":"{name}"}}"#)?;
            }
            TypeKind::Never => write!(writer, r#"{{"kind":"never"}}"#)?,
            TypeKind::Unknown => write!(writer, r#"{{"kind":"unknown"}}"#)?,
            TypeKind::Infer(_) => write!(writer, r#"{{"kind":"infer"}}"#)?,
            TypeKind::Param(param) => {
                write!(
                    writer,
                    r#"{{"kind":"param","id":{},"name":"#,
                    param.argument.as_u32()
                )?;

                let name = self
                    .scope
                    .iter()
                    .rev()
                    .find(|argument| argument.id == param.argument)
                    .map_or("?", |argument| argument.name.as_str());

                writer.string(name)?;
                writer.write_all(b"}")?;
            }
            TypeKind::Opaque(opaque) => {
                write!(writer, r#"{{"kind":"opaque","name":"#)?;
                writer.string(opaque.name.as_str())?;

                write!(writer, r#","repr":"#)?;
                self.r#type(writer, opaque.repr)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Intrinsic(IntrinsicType::List(list)) => {
                write!(writer, r#"{{"kind":"list","element":"#)?;
                self.r#type(writer, list.element)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Intrinsic(IntrinsicType::Dict(dict)) => {
                write!(writer, r#"{{"kind":"dict","key":"#)?;
                self.r#type(writer, dict.key)?;

                write!(writer, r#","value":"#)?;
                self.r#type(writer, dict.value)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Struct(r#struct) => {
                write!(writer, r#"{{"kind":"struct","fields":"#)?;
                writer.list(r#struct.fields.iter(), |writer, field| {
                    write!(writer, r#"{{"name":"#)?;
                    writer.string(field.name.as_str())?;

                    write!(writer, r#","type":"#)?;
                    self.r#type(writer, field.value)?;

                    writer.write_all(b"}")?;
                    Ok(())
                })?;

                writer.write_all(b"}")?;
            }
            TypeKind::Tuple(tuple) => {
                write!(writer, r#"{{"kind":"tuple","fields":"#)?;
                self.types(writer, &tuple.fields)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Union(union) => {
                write!(writer, r#"{{"kind":"union","variants":"#)?;
                self.types(writer, &union.variants)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Intersection(intersection) => {
                write!(writer, r#"{{"kind":"intersection","variants":"#)?;
                self.types(writer, &intersection.variants)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Closure(closure) => {
                write!(writer, r#"{{"kind":"closure","params":"#)?;
                self.types(writer, &closure.params)?;

                write!(writer, r#","returns":"#)?;
                self.r#type(writer, closure.returns)?;

                writer.write_all(b"}")?;
            }
            TypeKind::Generic(generic) => {
                let depth = self.scope.len();
                self.scope.extend(generic.arguments.iter().copied());

                write!(writer, r#"{{"kind":"generic","arguments":"#)?;
                writer.list(generic.arguments.iter(), |writer, argument| {
                    write!(writer, r#"{{"id":{},"name":"#, argument.id.as_u32())?;
                    writer.string(argument.name.as_str())?;

                    if let Some(constraint) = argument.constraint {
                        write!(writer, r#","constraint":"#)?;
                        self.r#type(writer, constraint)?;
                    }

                    writer.write_all(b"}")?;
                    Ok(())
                })?;

                write!(writer, r#","base":"#)?;
                self.r#type(writer, generic.base)?;

                writer.write_all(b"}")?;

                self.scope.truncate(depth);
            }
            TypeKind::Apply(apply) => {
                write!(writer, r#"{{"kind":"apply","substitutions":"#)?;
                writer.list(apply.substitutions.iter(), |writer, substitution| {
                    write!(
                        writer,
                        r#"{{"argument":{},"value":"#,
                        substitution.argument.as_u32()
                    )?;
                    self.r#type(writer, substitution.value)?;

                    writer.write_all(b"}")?;
                    Ok(())
                })?;

                write!(writer, r#","base":"#)?;
                self.r#type(writer, apply.base)?;

                writer.write_all(b"}")?;
            }
        }

        self.stack.pop();
        Ok(())
    }

    fn def<W>(&mut self, writer: &mut Writer<W>, def: TypeDef<'heap>) -> io::Result<()>
    where
        W: io::Write,
    {
        write!(writer, r#""arguments":"#)?;
        writer.list(def.arguments.iter(), |writer, argument| {
            write!(writer, r#"{{"id":{},"name":"#, argument.id.as_u32())?;
            writer.string(argument.name.as_str())?;

            writer.write_all(b"}")
        })?;

        write!(writer, r#","type":"#)?;
        self.r#type(writer, def.id)?;

        Ok(())
    }

    fn module<W>(
        &mut self,
        writer: &mut Writer<W>,
        path: &str,
        module: Module<'heap>,
    ) -> io::Result<()>
    where
        W: io::Write,
    {
        write!(writer, r#"{{"kind":"module","path":"#)?;
        writer.string(path)?;

        let mut children = Vec::new();

        write!(writer, r#","items":"#)?;
        writer.list(module.items, |writer, item| {
            write!(writer, r#"{{"name":"#)?;
            writer.string(item.name.as_str())?;

            match item.kind {
                ItemKind::Module(id) => {
                    write!(writer, r#","kind":"module""#)?;
                    children.push((format!("{path}::{}", item.name.as_str()), id));
                }
                ItemKind::Type(def) => {
                    write!(writer, r#","kind":"type","#)?;
                    self.def(writer, def)?;
                }
                ItemKind::Constructor(constructor) => {
                    write!(writer, r#","kind":"constructor","#)?;
                    self.def(writer, constructor.r#type)?;
                }
                ItemKind::Intrinsic(IntrinsicItem::Type(intrinsic)) => {
                    write!(writer, r#","kind":"intrinsic-type","path":"#)?;
                    writer.string(intrinsic.name.as_str())?;
                }
                ItemKind::Intrinsic(IntrinsicItem::Value(intrinsic)) => {
                    write!(writer, r#","kind":"intrinsic-value","path":"#)?;
                    writer.string(intrinsic.name.as_str())?;
                    write!(writer, ",")?;
                    self.def(writer, intrinsic.r#type)?;
                }
            }

            writer.write_all(b"}")?;
            Ok(())
        })?;

        writeln!(writer, "}}")?;

        for (path, id) in children {
            self.module(writer, &path, self.registry.module(id))?;
        }

        Ok(())
    }

    fn import<W>(
        &self,
        writer: &mut Writer<W>,
        name: Symbol<'heap>,
        item: Item<'heap>,
    ) -> io::Result<()>
    where
        W: io::Write,
    {
        let ancestors: Vec<_> = item.ancestors(self.registry).into_iter().collect();
        let mut module = String::new();

        // `ancestors` starts at the item's own module.
        for ancestor in ancestors.iter().rev() {
            module.push_str("::");
            module.push_str(ancestor.name.as_str());
        }

        write!(writer, r#"{{"kind":"import","name":"#)?;
        writer.string(name.as_str())?;

        let universe = match item.kind.universe() {
            Some(Universe::Type) => "type",
            Some(Universe::Value) => "value",
            None => {
                module.push_str("::");
                module.push_str(item.name.as_str());

                write!(writer, r#","target":{{"kind":"module","path":"#)?;
                writer.string(&module)?;

                return writeln!(writer, "}}}}");
            }
        };

        write!(writer, r#","target":{{"kind":"{universe}","module":"#)?;
        writer.string(&module)?;

        write!(writer, r#","name":"#)?;
        writer.string(item.name.as_str())?;

        writeln!(writer, "}}}}")
    }
}

fn main() -> std::io::Result<()> {
    let heap = Heap::new();
    let env = Environment::new(&heap);
    let registry = ModuleRegistry::new(&env);

    let mut dump = Dump {
        env: &env,
        registry: &registry,
        scope: Vec::new(),
        stack: Vec::new(),
    };

    let stdout = std::io::stdout().lock();
    let mut writer = Writer { out: stdout };

    // The registry keeps its roots in a hash map, whose order changes between runs.
    let mut roots: Vec<_> = registry
        .roots()
        .into_iter()
        .map(|id| registry.module(id))
        .collect();
    roots.sort_unstable_by(|left, right| left.name.as_str().cmp(right.name.as_str()));

    for module in roots {
        dump.module(&mut writer, &format!("::{}", module.name.as_str()), module)?;
    }

    let mut namespace = ModuleNamespace::new(&registry);
    namespace.import_prelude();

    let mut imports: Vec<_> = namespace
        .imports()
        .into_iter()
        .filter_map(|import| match import.item {
            ImportReference::Item(item) => Some((import.name, item)),
            // A binding names a local of a program, and the prelude has none.
            ImportReference::Binding(_) => None,
        })
        .collect();
    // The prelude imports the root modules in the order of the registry's hash map.
    imports.sort_by(|(left, _), (right, _)| left.as_str().cmp(right.as_str()));

    for (name, item) in imports {
        dump.import(&mut writer, name, item)?;
    }

    Ok(())
}
