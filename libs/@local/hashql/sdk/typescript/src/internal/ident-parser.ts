/** Identifier productions shared by standalone names and recursive type paths. @internal */
import { HashSet, Result, flow, pipe } from "effect";

import { characterClass, xidContinue, xidStart } from "./character-class.js";
import { preceded, skip } from "./parser-combinator.js";
import { ExpectedCharacterClass, ParserError } from "./parser-error.js";
import * as Parser from "./parser.js";

import type { CharacterClass } from "./character-class.js";
import type { ExpectedEndOfInput, ExpectedLiteral } from "./parser-error.js";

/**
 * Failures of an identifier prefix parse.
 *
 * @category Reasons
 * @since 0.1.0
 */
export type IdentReason = ExpectedCharacterClass | ExpectedLiteral;

/** An identifier, holding its name without the backticks of a quoted spelling. */
export interface Ident {
  readonly value: string;
}

/** A character of a bare operator name: an ASCII operator character, or a math or other symbol that does not start a word. */
export const symbolCharacter: CharacterClass = characterClass({
  name: "operator character",
  pattern: String.raw`[!#$%&*+\-/<=>?@\\^|~]|(?![\x00-\x7F]|\p{XID_Start})[\p{Sm}\p{So}]`,
});
/** A character HashQL takes between backticks: any except whitespace, a separator, an apostrophe, a backtick, and a control, format, private-use or unassigned character. */
export const quotedCharacter: CharacterClass = characterClass({
  name: "quoted identifier character",
  pattern: String.raw`[^\p{White_Space}\p{Z}\p{C}'\x60]`,
});

/** One or more characters from a class, retaining the complete spelling. */
const word = (
  characters: CharacterClass,
): Parser.Parser<string, ExpectedCharacterClass> =>
  pipe(
    Parser.make(),
    Parser.charIn(characters),
    Parser.takeWhile(characters),
    Parser.map(([[, first], rest]) => first + rest),
  );

const token = <const T extends string>(
  text: T,
): Parser.Parser<T, ExpectedLiteral> =>
  pipe(
    Parser.make(),
    Parser.literal(text),
    Parser.map(([, value]) => value),
  );

const backtick = token("`");

export const lexicalValue: Parser.Parser<
  string,
  ExpectedCharacterClass | ExpectedLiteral
> = pipe(
  Parser.choice(
    pipe(
      Parser.make(),
      Parser.charIn(xidStart),
      Parser.map(([, first]) => first),
    ),
    pipe(
      token("_"),
      Parser.charIn(xidContinue),
      Parser.map(([first, second]) => first + second),
    ),
  ),
  Parser.takeWhile(xidContinue),
  Parser.map(([first, rest]) => first + rest),
);

export const symbolValue: Parser.Parser<string, ExpectedCharacterClass> =
  word(symbolCharacter);

/** Unquoted operator run, stopping before `//` because `//` starts a line comment in Basin. */
const bareSymbolValue: Parser.Parser<string, ExpectedCharacterClass> =
  Parser.from({
    parse: (input) =>
      symbolValue.parse(input).pipe(
        Result.flatMap((state) => {
          const commentStart = state.output.indexOf("//");
          if (commentStart === -1) {
            return Result.succeed(state);
          }

          if (commentStart === 0) {
            return Result.fail(
              new ParserError({
                offset: 0,
                expected: HashSet.make(
                  ExpectedCharacterClass({
                    name: symbolCharacter.name,
                    pattern: symbolCharacter.pattern,
                  }),
                ),
              }),
            );
          }

          return Result.succeed({
            output: state.output.slice(0, commentStart),
            input: input.slice(commentStart),
          });
        }),
      ),
    schema: symbolValue.schema,
  });

export const quotedValue: Parser.Parser<string, ExpectedCharacterClass> =
  word(quotedCharacter);

const named = (value: string): Ident => ({ value });

const lexical = pipe(lexicalValue, Parser.map(named));
const bareSymbol = pipe(bareSymbolValue, Parser.map(named));

/** Accepts any name between backticks. */
const quoted = pipe(
  quotedValue,
  Parser.map(named),
  skip(backtick),
  preceded(backtick),
);

/** The access operators `.` and `[]`. Each is a whole name and never part of an operator run. */
const accessOperator = pipe(
  Parser.choice(token("."), token("[]")),
  Parser.map(named),
);

/** Identifier parser for type-position names, where bare operator characters belong to the type grammar. */
export const canonicalIdentifier: Parser.Parser<Ident, IdentReason> =
  Parser.choice(quoted, lexical);

/** A bare operator name: an operator run, `.` or `[]`. */
export const operatorIdentifier: Parser.Parser<Ident, IdentReason> =
  Parser.choice(bareSymbol, accessOperator);

/** Prefix parser for any identifier, a word before an operator where a character is both. */
export const identifier: Parser.Parser<Ident, IdentReason> = Parser.choice(
  canonicalIdentifier,
  operatorIdentifier,
);
/** Full-consumption identifier parser, retaining offsets and semantic reasons. */
export const completeIdentifier: Parser.Parser<
  Ident,
  IdentReason | ExpectedEndOfInput
> = Parser.eof(identifier);

/** Writes a name between backticks, the one spelling HashQL reads for every name. */
export const compileIdent = (ident: Ident): string => `\`${ident.value}\``;

/** Decodes one name without discarding structured failures. */
export const parseIdent: (
  input: string,
) => Result.Result<Ident, ParserError<IdentReason | ExpectedEndOfInput>> = flow(
  completeIdentifier.parse,
  Result.map((state) => state.output),
);
