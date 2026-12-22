/**
 * The signatures of the prelude that the SDK writes by hand.
 *
 * The SDK prints every other signature of the prelude from the standard library of the HashQL compiler. `Prelude` re-exports these types.
 *
 * @since 0.1.0
 * @module
 */
import type * as Type from "../Type.js";

/**
 * The signature of the prelude's `+`, `-` and `*`.
 *
 * Each operand must be an Integer or a Number. The result is Integer when both operands are Integer and Number otherwise, because Integer is a subtype of Number. Other operands select parameters that no argument satisfies, with a Never result.
 *
 * @category Signatures
 * @since 0.1.0
 */
export interface Arithmetic extends Type.FunctionSignature {
  readonly type: this["Target"] extends readonly [
    infer L extends Type.PrimitiveInteger | Type.PrimitiveNumber,
    infer R extends Type.PrimitiveInteger | Type.PrimitiveNumber,
  ]
    ? Type.Function<
        readonly [L, R],
        [L, R] extends [Type.PrimitiveInteger, Type.PrimitiveInteger]
          ? Type.PrimitiveInteger
          : Type.PrimitiveNumber
      >
    : Type.Function<readonly [Type.Never, Type.Never], Type.Never>;
}
