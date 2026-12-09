/**
 * The declarations of HashQL's prelude, the names a program uses without an import.
 *
 * {@link builtin} holds them as a scope of modules, types and values. The SDK prints its tables from the standard library of the HashQL compiler, so a name, its path and its signature are the compiler's. Addition, subtraction and multiplication are the exception. They take the {@link @local/hashql#Program.Prelude.Arithmetic | `Prelude.Arithmetic`} signature, which this module re-exports.
 *
 * @since 0.1.0
 * @module
 */

import * as Stdlib from "./stdlib.gen.js";

export type * from "./PreludeTypes.js";

type Generated = typeof Stdlib.prelude;

/**
 * The scope type of {@link builtin}.
 *
 * @category Prelude
 * @since 0.1.0
 */
export interface Builtin extends Generated {}

/**
 * The names of HashQL's prelude as module, type and value tables.
 *
 * - `types` holds the primitive types `Integer`, `Number`, `String`, `Boolean`, `Null`, `Unknown` and `Never`, with `?` for `Unknown` and `!` for `Never`. It also holds `Url`, `None` and the generic types `List`, `Dict`, `Option`, `Some`, `Result`, `Ok` and `Err`.
 * - `values` holds the constructors `Some`, `None`, `Ok`, `Err` and `Url`, and the operators under the names HashQL gives them. The arithmetic operators are `+`, `-`, `*`, `/`, `%`, `mod`, `**`, `sqrt` and `cbrt`, and the last three have the second names `↑`, `√` and `∛`. The comparisons are `==`, `!=`, `<`, `<=`, `>` and `>=`. The Boolean operators are `!`, `&&` and `||`, and the bitwise operators are `&`, `|`, `^`, `~`, `<<` and `>>`.
 * - `modules` holds the three roots of the standard library: `core`, `graph` and `kernel`. {@link @local/hashql#Program.Namespace.modules | `Namespace.modules`} gives each root as a view that has its child modules and its exports as properties, so `Namespace.modules(builtin).core.math.add` is `::core::math::add`.
 *
 * A name of the prelude refers to its declaration by the absolute path of that declaration, so `+` emits <code>::\`core\`::\`math\`::\`add\`</code>. An operator's name is no JavaScript identifier, and a destructuring pattern gives it a local name: `const { "+": add } = builtin.values`.
 *
 * A type that takes arguments accepts structural shorthand as well as type expressions, so `List(String)` and `List(builtin.types.String)` emit the same type. The SDK takes each signature on trust, and the HashQL compiler checks the emitted calls. `+`, `-` and `*` accept Integer and Number operands, as {@link @local/hashql#Program.Prelude.Arithmetic | `Prelude.Arithmetic`} describes. An operation the standard library declares for `Number`, such as `/`, refuses an Integer operand. {@link @local/hashql#Program.Expression.assume | `Expression.assume`} gives such an operand the type `Number`.
 *
 * HashQL's prelude also names the types `Union`, `Intersection`, `|` and `&`. `builtin` leaves them out, because each takes any number of arguments. It also leaves out the special forms, such as `if` and `let`, because the SDK builds each with a constructor of its own.
 *
 * {@link @local/hashql#Program.Namespace.flatten | `Namespace.flatten`} joins the three tables of `builtin` into one object. In it, `Url` is both the type and its constructor.
 *
 * @example <caption>Use prelude types and functions outside a program callback.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr, Program } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Expression, Prelude } = Program;
 * const { types, values } = Prelude.builtin;
 * const { "+": add } = values;
 * const compile = (value: Program.Expression.Value.Any): string =>
 *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(value)));
 *
 * assert.equal(
 *   compile(Expression.input("names", types.List(String))),
 *   '["::kernel::special_form::input","`names`","::`kernel`::`type`::`List`<::`kernel`::`type`::`String`>"]',
 * );
 * assert.equal(
 *   compile(add(Expression.input("offset", types.Integer), 1n)),
 *   '["::`core`::`math`::`add`",["::kernel::special_form::input","`offset`","::`kernel`::`type`::`Integer`"],{"#literal":1}]',
 * );
 * ```
 *
 * @example <caption>Use one flattened name as a type and as a value constructor.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr, Program } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Expression, Namespace, Prelude } = Program;
 * const home = "https://hash.ai/";
 * const { Url, "==": eq } = Namespace.flatten(Prelude.builtin);
 * const result = eq(Expression.input("site", Url), Url(home));
 * assert.equal(
 *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(result))),
 *   `["::\`core\`::\`cmp\`::\`eq\`",["::kernel::special_form::input","\`site\`","::\`core\`::\`url\`::\`Url\`"],["::\`core\`::\`url\`::\`Url\`",{"#literal":"${home}"}]]`,
 * );
 * ```
 *
 * @example <caption>Reach a declaration the prelude does not name.</caption>
 * ```ts
 * import assert from "node:assert/strict";
 * import { JExpr, Program } from "@local/hashql";
 * import { Result } from "effect";
 *
 * const { Expression, Namespace, Prelude } = Program;
 * const { uuid } = Namespace.modules(Prelude.builtin).core;
 * const id = Expression.input("id", uuid.Uuid);
 * assert.equal(
 *   JExpr.compile(Result.getOrThrow(Expression.toJExpr(id))),
 *   '["::kernel::special_form::input","`id`","::`core`::`uuid`::`Uuid`"]',
 * );
 * ```
 *
 * @category Prelude
 * @since 0.1.0
 */
export const builtin: Builtin = Stdlib.prelude;
