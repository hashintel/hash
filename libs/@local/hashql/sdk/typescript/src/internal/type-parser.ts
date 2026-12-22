/** Recursive path and type productions. A type does not mix `|` and `&` at one level. @internal */
import { Data, MutableHashSet, Option, Result, Schema, pipe } from "effect";

import * as Ident from "../JExpr/Ident.js";
import { characterClass } from "./character-class.js";
import { canonicalIdentifier, operatorIdentifier } from "./ident-parser.js";
import { isStackOverflow } from "./overflow.js";
import {
  cut,
  preceded,
  repeat,
  separated,
  skip,
  suspend,
} from "./parser-combinator.js";
import { ParserError } from "./parser-error.js";
import * as Parser from "./parser.js";

import type { Path, Segment, SegmentArgument } from "../JExpr/Path.js";
import type { Type } from "../JExpr/Type/schema.js";
import type { IdentReason } from "./ident-parser.js";
import type {
  ExpectedEndOfInput,
  ExpectedLiteral,
  ExpectedProgress,
} from "./parser-error.js";

/**
 * The input nests deeper than the call stack lets the parser follow. Its offset is 0, because the parser cannot tell where the stack ran out.
 *
 * @category Reasons
 * @since 0.1.0
 */
export interface NestingTooDeep {
  readonly _tag: "NestingTooDeep";
}

export const NestingTooDeep: Data.TaggedEnum.Constructor<NestingTooDeep>["NestingTooDeep"] =
  Data.taggedEnum<NestingTooDeep>().NestingTooDeep;

/**
 * A struct type names the same field twice. Its offset is the end of the struct, because the parser compares names after it reads every field.
 *
 * @category Reasons
 * @since 0.1.0
 */
export interface DuplicateStructField {
  readonly _tag: "DuplicateStructField";
  readonly name: Ident.Ident;
}

export const DuplicateStructField: Data.TaggedEnum.Constructor<DuplicateStructField>["DuplicateStructField"] =
  Data.taggedEnum<DuplicateStructField>().DuplicateStructField;

/**
 * A type mixes `|` and `&` at one level, such as `A | B & C`. Its offset is the first operator that differs from the level's first operator. Parentheses group one side, as in `(A | B) & C`.
 *
 * @category Reasons
 * @since 0.1.0
 */
export interface MixedTypeOperators {
  readonly _tag: "MixedTypeOperators";
}

export const MixedTypeOperators: Data.TaggedEnum.Constructor<MixedTypeOperators>["MixedTypeOperators"] =
  Data.taggedEnum<MixedTypeOperators>().MixedTypeOperators;

/**
 * All syntax and semantic reasons this recursive grammar can report.
 *
 * @category Reasons
 * @since 0.1.0
 */
export type TypeReason =
  | IdentReason
  | ExpectedEndOfInput
  | ExpectedProgress
  | NestingTooDeep
  | DuplicateStructField
  | MixedTypeOperators;
type TypeParser = Parser.Parser<Type, TypeReason>;

const token = <const T extends string>(
  text: T,
): Parser.Parser<T, ExpectedLiteral> =>
  pipe(
    Parser.make(),
    Parser.literal(text),
    Parser.map(([, value]) => value),
  );
const whitespace = pipe(
  Parser.make(),
  Parser.takeWhile(
    characterClass({ name: "ASCII whitespace", pattern: "[ \\t\\r\\n]" }),
  ),
);
const ws = <T, R extends TypeReason>(
  parser: Parser.Parser<T, R>,
): Parser.Parser<T, R> => pipe(parser, preceded(whitespace), skip(whitespace));
const comma = ws(token(","));
const colon = ws(token(":"));
const closeParen = ws(cut(token(")")));
const infer = pipe(
  token("_"),
  Parser.map((): Type => ({ _tag: "Infer" })),
);
const never = pipe(
  token("!"),
  Parser.map((): Type => ({ _tag: "Never" })),
);
const unknown = pipe(
  token("?"),
  Parser.map((): Type => ({ _tag: "Unknown" })),
);

/** Fails, committed, at `operator` after any whitespace, and otherwise succeeds without consuming input or proposing source. */
const rejectOperator = (
  operator: "|" | "&",
): Parser.Parser<undefined, MixedTypeOperators> =>
  Parser.from({
    parse: (input) => {
      const offset = Result.match(whitespace.parse(input), {
        onSuccess: (state) => input.length - state.input.length,
        onFailure: () => 0,
      });

      if (input.startsWith(operator, offset)) {
        return Result.fail(
          ParserError.at(offset, MixedTypeOperators()).commit(),
        );
      }

      return Result.succeed({ input, output: undefined });
    },
    schema: () => Schema.Literal(""),
  });

/** Syntax constructors that the schema module supplies after initializing its classes. */
export interface PathConstructors {
  readonly argument: (bound: Type) => SegmentArgument;
  readonly constraint: (name: Ident.Ident, bound: Type) => SegmentArgument;
  readonly segment: (
    name: Ident.Ident,
    args: readonly SegmentArgument[],
  ) => Segment;
  readonly path: (
    rooted: boolean,
    segments: readonly [Segment, ...Segment[]],
  ) => Path;
}

/** Recursive productions used by path parsing and source generation. */
export interface Grammar {
  readonly path: Parser.Parser<Path, TypeReason>;
  readonly typeSyntax: TypeParser;
  readonly completePath: Parser.Parser<Path, TypeReason>;
  readonly parsePath: (
    input: string,
  ) => Result.Result<Path, ParserError<TypeReason>>;
}

// The struct schema rejects repeated names, so the parser rejects them before a caller can build a struct the schema refuses. Names compare by `Ident.name`, as the schema's check compares them, so two spellings of one name are a repeat.
const distinctFields = (
  members: readonly (readonly [Ident.Ident, Type])[],
): Result.Result<Type, DuplicateStructField> => {
  const seen = MutableHashSet.empty<Ident.Name>();
  for (const [name] of members) {
    const interned = Ident.name(name);
    if (MutableHashSet.has(seen, interned)) {
      return Result.fail(DuplicateStructField({ name }));
    }

    MutableHashSet.add(seen, interned);
  }

  return Result.succeed({ _tag: "Struct", members });
};

/** Groups, tuples and structs share the enclosing recursive type parser. */
const typeAtom = (
  typeSyntax: TypeParser,
  path: Parser.Parser<Path, TypeReason>,
): TypeParser => {
  const reference = pipe(
    path,
    Parser.map((value): Type => ({ _tag: "Reference", path: value })),
  );

  const structField = pipe(
    canonicalIdentifier, //
    skip(cut(colon)),
    Parser.and(typeSyntax),
  );

  const struct = pipe(
    canonicalIdentifier,
    skip(colon),
    Parser.and(typeSyntax),
    Parser.and(repeat(preceded(comma)(structField))),
    skip(Parser.optional(token(","))),
    skip(closeParen),
    Parser.tryMap(([first, rest]) => distinctFields([first, ...rest])),
  );

  const tupleTail = pipe(
    typeSyntax,
    separated(comma),
    skip(Parser.optional(token(","))),
    Parser.optional,
    Parser.map(Option.getOrElse((): readonly Type[] => [])),
    preceded(token(",")),
    skip(closeParen),
  );

  const groupOrTuple = pipe(
    typeSyntax,
    Parser.and(
      Parser.choice(
        pipe(
          token(")"),
          Parser.map(() => Option.none<readonly Type[]>()),
        ),
        pipe(tupleTail, Parser.map(Option.some)),
      ),
    ),
    Parser.map(([first, tail]): Type =>
      Option.match(tail, {
        onNone: () => first,
        onSome: (rest) => ({ _tag: "Tuple", members: [first, ...rest] }),
      }),
    ),
  );

  const paren = pipe(
    Parser.choice(
      pipe(
        token(":"),
        skip(token(")")),
        Parser.map((): Type => ({ _tag: "Struct", members: [] })),
      ),
      pipe(
        token(")"),
        Parser.map((): Type => ({ _tag: "Tuple", members: [] })),
      ),
      struct,
      groupOrTuple,
    ),
    cut,
    preceded(ws(token("("))),
  );

  return Parser.choice(reference, infer, never, unknown, paren);
};

/** An atom, or a union or intersection of atoms. The first operator after the first atom fixes the level's operator. */
const makeTypeOperation = (atom: TypeParser): TypeParser => {
  /** Reads one or more `operator` members, then refuses the other operator at the same level. */
  const operatorRun = (
    operator: "|" | "&",
    other: "|" | "&",
  ): Parser.Parser<readonly [Type, ...Type[]], TypeReason> => {
    const member = pipe(atom, preceded(ws(token(operator))));

    return pipe(
      member,
      Parser.and(repeat(member)),
      Parser.map(([first, rest]): readonly [Type, ...Type[]] => [
        first,
        ...rest,
      ]),
      skip(rejectOperator(other)),
    );
  };

  return pipe(
    atom,
    Parser.and(
      Parser.optional(
        Parser.choice(
          pipe(
            operatorRun("|", "&"),
            Parser.map((rest) => ["Union", rest] as const),
          ),
          pipe(
            operatorRun("&", "|"),
            Parser.map((rest) => ["Intersection", rest] as const),
          ),
        ),
      ),
    ),
    Parser.map(([first, tail]): Type =>
      Option.match(tail, {
        onNone: () => first,
        onSome: ([_tag, rest]) => ({ _tag, members: [first, ...rest] }),
      }),
    ),
  );
};

/** Builds the recursive grammar without importing its runtime value implementations. */
export const makeGrammar = (construct: PathConstructors): Grammar => {
  /** Recursive type grammar shared by path arguments and parenthesized types. */
  const typeSyntax: TypeParser = suspend(
    // oxlint-disable-next-line no-use-before-define -- Resolved after module initialization.
    () => ws(typeOperation),
  );

  const argument = pipe(
    typeSyntax,
    Parser.map((bound): SegmentArgument => construct.argument(bound)),
  );

  const constraint = pipe(
    canonicalIdentifier,
    skip(colon),
    Parser.and(typeSyntax),
    Parser.map(([name, bound]): SegmentArgument =>
      construct.constraint(name, bound),
    ),
  );

  const argumentsList = pipe(
    Parser.choice(constraint, argument),
    separated(comma),
    skip(Parser.optional(token(","))),
    preceded(ws(token("<"))),
    skip(ws(cut(token(">")))),
    Parser.optional,
    Parser.map(Option.getOrElse((): readonly SegmentArgument[] => [])),
  );

  const typeSegment = pipe(
    canonicalIdentifier,
    Parser.and(argumentsList),
    Parser.map(([name, args]) => construct.segment(name, args)),
  );

  /** A bare operator name takes no arguments, because `<` and `>` are operator characters. */
  const segment = Parser.choice(
    typeSegment,
    pipe(
      operatorIdentifier,
      Parser.map((name) => construct.segment(name, [])),
    ),
  );

  const root = pipe(
    ws(token("::")),
    Parser.optional,
    Parser.map(Option.isSome),
  );

  /** Prefix parser for paths with arguments on any segment. */
  const path: Parser.Parser<Path, TypeReason> = pipe(
    root,
    Parser.and(separated(ws(token("::")))(segment)),
    Parser.map(([rooted, segments]) => construct.path(rooted, segments)),
  );

  /** Prefix parser for paths inside type syntax, where bare symbols cannot appear unquoted. */
  const typePath: Parser.Parser<Path, TypeReason> = pipe(
    root,
    Parser.and(separated(ws(token("::")))(typeSegment)),
    Parser.map(([rooted, segments]) => construct.path(rooted, segments)),
  );

  const atom = typeAtom(typeSyntax, typePath);
  const typeOperation = makeTypeOperation(atom);

  /** Requires complete path consumption, including any trailing whitespace the grammar permits. */
  const completePath: Parser.Parser<Path, TypeReason> = Parser.eof(path);

  /** Parses a complete path without converting its structured failures to optional absence. A stack overflow fails with {@link NestingTooDeep}. */
  const parsePath = (
    input: string,
  ): Result.Result<Path, ParserError<TypeReason>> => {
    try {
      return Result.map(completePath.parse(input), (state) => state.output);
    } catch (error) {
      if (isStackOverflow(error)) {
        return Result.fail(ParserError.at(0, NestingTooDeep()));
      }

      throw error;
    }
  };

  return { path, typeSyntax, completePath, parsePath };
};
