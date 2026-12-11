/**
 * HashQL syntax construction, semantic type descriptors and J-Expr encoding.
 *
 * {@link Program.Expression} builds typed HashQL expressions from program inputs, literals, projections and calls. An expression's type records the program inputs it requires. {@link Program.Expression.toJExpr} returns the expression's J-Expr syntax or the construction failure it stored. {@link Program.program} wraps a root expression as a program. {@link Program.compile} serializes the program to J-Expr JSON text.
 *
 * {@link JExpr} builds and checks syntax trees, then encodes them as J-Expr JSON. {@link Program.TypeExpression} annotates type syntax with trusted semantic descriptors from {@link Type}, retaining construction failures from {@link Program.ProgramError}. The HashQL compiler owns name resolution and type checking.
 *
 * {@link Client} is the connection to the HashQL endpoint of a Graph API. {@link Client.run} sends a program there with the values of its inputs, and the Graph API compiles and evaluates it. A run succeeds with the value the program evaluates to, as the JavaScript value {@link Value.Value} types from the type of the program. A run that fails does so with a {@link ClientError.ClientError}. {@link Diagnostic} types the issues the Graph API reports for a program, whether or not they failed it.
 *
 * @since 0.1.0
 * @module
 */
export * as Client from "./Client.js";
export * as ClientError from "./ClientError.js";
export * as Diagnostic from "./Diagnostic.js";
export * as JExpr from "./JExpr/index.js";
export * as Program from "./Program/index.js";
export type * as Type from "./Type.js";
export * as Value from "./Value.js";
