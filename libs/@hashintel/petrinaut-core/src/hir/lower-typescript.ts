/**
 * Lowers user-authored TypeScript into the HIR.
 *
 * The lowering accepts the analyzable subset of TypeScript that Petrinaut
 * user code is written in. Dynamics/lambda/kernel code comes in two forms
 * (see `user-code-form.ts`): a module of the form
 *
 *   export default <Ctor>((tokens, parameters) => <expression or block>)
 *
 * or a bare function body ending in `return`, with the input object and
 * `parameters` ambient. Either way the body is a pure expression tree —
 * `const` bindings (with object and array destructuring), guard-clause
 * `if`/early returns, ternaries, arithmetic/logic, `Math.*` calls,
 * token/parameter access, `.map(...)` comprehensions and `Distribution.*`
 * constructors.
 *
 * Anything outside that subset short-circuits lowering and produces a single
 * `HirDiagnostic` whose span points at the offending syntax in the
 * user-visible source text. The HIR pipeline is the only compiler, so these
 * surface as errors in the LSP and the affected item cannot simulate until
 * fixed.
 */
import ts from "@typescript/typescript6";

import {
  isSupportedArity,
  MAX_DIFFERENTIAL_EQUATION_ARITY,
} from "../document/equation-arity";
import { HIR_MATH_FNS, HIR_STRING_FNS, walkHir } from "./hir";
import {
  AMBIENT_INPUT_NAMES,
  detectUserCodeForm,
  dynamicsInputName,
  getStateConstraintExpression,
  SINGLE_TOKEN_INPUT_NAME,
  type DualFormSurfaceKind,
} from "./user-code-form";

import type {
  HirBinaryOp,
  HirDiagnostic,
  HirDistributionKind,
  HirExpr,
  HirFunction,
  HirLetBinding,
  HirFunctionSurfaceKind,
  HirMathFn,
  HirSurfaceKind,
  Span,
} from "./hir";

export type LowerTypeScriptResult =
  | { ok: true; fn: HirFunction; diagnostics: HirDiagnostic[] }
  | { ok: false; diagnostics: HirDiagnostic[] };

export type LowerTypeScriptOptions = {
  /**
   * The dynamics equation's arity (`HirDynamicsContext.arity`). With it,
   * the module form declares one parameter per coupled token followed by an
   * optional `parameters`, and the bare-body form sees `token` for an
   * arity of 1 and the `tokens` tuple above that. Ignored for other
   * surfaces.
   */
  arity?: number;
};

const CONSTRUCTOR_NAMES: Record<DualFormSurfaceKind, string> = {
  dynamics: "Dynamics",
  lambda: "Lambda",
  kernel: "TransitionKernel",
};

/** User-facing surface names for bare-body diagnostics. */
const SURFACE_LABELS: Record<DualFormSurfaceKind, string> = {
  dynamics: "Differential equation",
  lambda: "Lambda",
  kernel: "Transition kernel",
};

/**
 * Metric user code is a bare function *body* (with `state` in scope and net
 * `parameters` available ambiently), not an `export default` module. It is
 * wrapped in this prefix (plus a closing `\n}`) before parsing; all spans in
 * the lowering result are shifted back by the prefix length so they map onto
 * the raw user body.
 */
const METRIC_PREFIX = "(state) => {\n";
const METRIC_SUFFIX = "\n}";

/**
 * Scenario code-mode initial state is a bare function *body* like metric
 * code, with `parameters` and `scenario` ambient and no declared parameters.
 */
const SCENARIO_CODE_PREFIX = "() => {\n";
const SCENARIO_CODE_SUFFIX = "\n}";

/**
 * A scenario expression (parameter override / uncoloured place count) is a
 * single expression; the parentheses force expression parsing (an object
 * literal would otherwise parse as a block).
 */
const SCENARIO_EXPRESSION_PREFIX = "() => (\n";
const SCENARIO_EXPRESSION_SUFFIX = "\n)";

/** Bare-body surfaces: wrapped in prefix/suffix for parsing, spans shifted
 * back onto the raw user text afterwards. */
const WRAPPED_SURFACES: Partial<
  Record<
    HirSurfaceKind,
    {
      prefix: string;
      suffix: string;
      lower: (lowering: Lowering) => HirFunction;
    }
  >
> = {
  metric: {
    prefix: METRIC_PREFIX,
    suffix: METRIC_SUFFIX,
    lower: (lowering) => lowering.lowerMetricModule(),
  },
  "scenario-code": {
    prefix: SCENARIO_CODE_PREFIX,
    suffix: SCENARIO_CODE_SUFFIX,
    lower: (lowering) => lowering.lowerScenarioModule("scenario-code"),
  },
  "scenario-expression": {
    prefix: SCENARIO_EXPRESSION_PREFIX,
    suffix: SCENARIO_EXPRESSION_SUFFIX,
    lower: (lowering) => lowering.lowerScenarioModule("scenario-expression"),
  },
};

const DISTRIBUTION_FACTORIES: Record<string, HirDistributionKind> = {
  Gaussian: "gaussian",
  Uniform: "uniform",
  Lognormal: "lognormal",
};

const MATH_CONSTANTS = new Set(["PI", "E"]);

const BINARY_OPS: Partial<Record<ts.SyntaxKind, HirBinaryOp>> = {
  [ts.SyntaxKind.PlusToken]: "+",
  [ts.SyntaxKind.MinusToken]: "-",
  [ts.SyntaxKind.AsteriskToken]: "*",
  [ts.SyntaxKind.SlashToken]: "/",
  [ts.SyntaxKind.PercentToken]: "%",
  [ts.SyntaxKind.AsteriskAsteriskToken]: "**",
  [ts.SyntaxKind.LessThanToken]: "<",
  [ts.SyntaxKind.LessThanEqualsToken]: "<=",
  [ts.SyntaxKind.GreaterThanToken]: ">",
  [ts.SyntaxKind.GreaterThanEqualsToken]: ">=",
  [ts.SyntaxKind.EqualsEqualsToken]: "==",
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: "==",
  [ts.SyntaxKind.ExclamationEqualsToken]: "!=",
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: "!=",
  [ts.SyntaxKind.AmpersandAmpersandToken]: "&&",
  [ts.SyntaxKind.BarBarToken]: "||",
};

/** `Omit` distributed over a union, preserving each variant's shape. */
type DistributiveOmit<Type, Keys extends PropertyKey> = Type extends unknown
  ? Omit<Type, Keys>
  : never;

/** Internal signal used to short-circuit lowering with one diagnostic. */
class LowerError extends Error {
  diagnostic: HirDiagnostic;

  constructor(diagnostic: HirDiagnostic) {
    super(diagnostic.message);
    this.diagnostic = diagnostic;
  }
}

export type HirLoweringScope = {
  /** In-scope local names: fn params, `const` bindings, map params. */
  locals: Set<string>;
  /** Locals whose bound value is distribution-valued (drives `.map`
   * disambiguation between arrays and distributions). */
  distributionLocals: Set<string>;
  /** Identifiers introduced by object-destructured map params, mapped to the
   * synthetic parameter they read from. */
  destructuredFields: Map<string, string>;
  /** Identifiers introduced by destructuring the top-level parameters
   * function parameter, mapped to the model parameter they read. */
  parameterAliases: Map<string, string>;
  /** Name of the `parameters` function parameter, if declared. */
  parametersName: string | null;
  /** Identifiers introduced by destructuring the ambient scenario object,
   * mapped to the scenario parameter they read. */
  scenarioAliases: Map<string, string>;
  /** Name of the ambient scenario object (scenario surfaces only). */
  scenarioName: string | null;
};

/**
 * What a statement list builds. The expression HIR builds `let` and `cond`
 * nodes; a surface with a tree of its own (the view HIR) supplies its own.
 */
export type HirStatementBuilder<T> = {
  /** The returned expression. */
  tail(expression: ts.Expression, scope: HirLoweringScope): T;
  /** `const` bindings in scope for `body`; `anchor` spans the block. */
  bindings(bindings: HirLetBinding[], body: T, anchor: ts.Node): T;
  /** A terminating or guard `if`. */
  branch(
    condition: HirExpr,
    thenBranch: T,
    elseBranch: T,
    statement: ts.IfStatement,
  ): T;
};

/**
 * The expression lowering as a surface with a tree of its own uses it: the
 * view HIR lowers JSX itself and hands every expression, block body and
 * callback here, so scopes, bindings and the accepted expression subset
 * have one owner.
 */
export type HirExpressionLowering = {
  spanOf(node: ts.Node): Span;
  /** Stops the lowering with one positioned diagnostic. */
  fail(node: ts.Node, code: string, message: string): never;
  newScope(): HirLoweringScope;
  lowerExpr(node: ts.Expression, scope: HirLoweringScope): HirExpr;
  lowerBlockAs<T>(
    block: ts.Block | ts.SourceFile,
    outerScope: HirLoweringScope,
    builder: HirStatementBuilder<T>,
  ): T;
  lowerCallbackParameters(
    callback: ts.ArrowFunction | ts.FunctionExpression,
    scope: HirLoweringScope,
  ): {
    param: { name: string; span: Span };
    indexParam: { name: string; span: Span } | undefined;
    bodyScope: HirLoweringScope;
  };
  bindInputParameter(
    parameter: ts.ParameterDeclaration,
    syntheticName: string,
    scope: HirLoweringScope,
  ): { name: string; span: Span };
  makeBoolLit(node: ts.Node, value: boolean): HirExpr;
  makeStringLit(node: ts.Node, value: string): HirExpr;
};

/** Introduces `name` as a local, shadowing any distribution marking,
 * destructured-field routing, or ambient alias it previously had. */
function shadowAsLocal(scope: HirLoweringScope, name: string): void {
  scope.locals.add(name);
  scope.distributionLocals.delete(name);
  scope.destructuredFields.delete(name);
  scope.parameterAliases.delete(name);
  scope.scenarioAliases.delete(name);
}

function childScope(scope: HirLoweringScope): HirLoweringScope {
  return {
    locals: new Set(scope.locals),
    distributionLocals: new Set(scope.distributionLocals),
    destructuredFields: new Map(scope.destructuredFields),
    parameterAliases: new Map(scope.parameterAliases),
    parametersName: scope.parametersName,
    scenarioAliases: new Map(scope.scenarioAliases),
    scenarioName: scope.scenarioName,
  };
}

/** The ambient object metric, lambda and kernel code read metrics through. */
const METRICS_OBJECT_NAME = "metrics";

const METRIC_READING_SURFACES: ReadonlySet<HirSurfaceKind> = new Set([
  "metric",
  "lambda",
  "kernel",
]);

class Lowering {
  private nextId = 0;

  /**
   * Whether the code is a bare body, which reads its input by an ambient
   * name. The module form's callback names its own parameters.
   */
  private bareBody = false;

  constructor(
    private readonly sourceFile: ts.SourceFile,
    private readonly surface: HirSurfaceKind,
    private readonly options: LowerTypeScriptOptions = {},
  ) {}

  spanOf(node: ts.Node): Span {
    const start = node.getStart(this.sourceFile);
    return { start, length: node.getWidth(this.sourceFile) };
  }

  fail(node: ts.Node, code: string, message: string): never {
    throw new LowerError({
      code,
      message,
      severity: "error",
      span: this.spanOf(node),
    });
  }

  private make<Init extends DistributiveOmit<HirExpr, "id" | "span">>(
    node: ts.Node,
    expr: Init,
  ): Extract<HirExpr, { kind: Init["kind"] }> {
    return {
      ...expr,
      id: this.nextId++,
      span: this.spanOf(node),
    } as unknown as Extract<HirExpr, { kind: Init["kind"] }>;
  }

  /**
   * Lowers a wrapped metric body (`(state) => { <user body> }`, see
   * `METRIC_PREFIX`). Spans are still relative to the wrapped text — the
   * caller shifts them back onto the raw user body.
   */
  lowerMetricModule(): HirFunction {
    const [statement, ...rest] = this.sourceFile.statements;
    if (rest.length > 0) {
      this.fail(
        rest[0]!,
        "hir:unsupported-statement",
        "Metric code must be a single function body ending in `return`.",
      );
    }
    const arrow =
      statement &&
      ts.isExpressionStatement(statement) &&
      ts.isArrowFunction(statement.expression)
        ? statement.expression
        : null;
    const arrowBody = arrow && ts.isBlock(arrow.body) ? arrow.body : null;
    if (!arrow || !arrowBody) {
      throw new LowerError({
        code: "hir:unsupported-syntax",
        message: "Metric code must be a function body ending in `return`.",
        severity: "error",
        span: { start: 0, length: Math.max(this.sourceFile.text.length, 1) },
      });
    }
    const stateParam = arrow.parameters[0]!;
    const scope: HirLoweringScope = {
      locals: new Set(["state"]),
      distributionLocals: new Set(),
      destructuredFields: new Map(),
      parameterAliases: new Map(),
      // Net parameters are ambient in metric code: `parameters.<name>` (and
      // `const { <name> } = parameters`) lower to parameter reads even though
      // `parameters` is not a declared function argument. Scenario parameters
      // are not exposed.
      parametersName: "parameters",
      scenarioAliases: new Map(),
      scenarioName: null,
    };
    const body = this.lowerBlock(arrowBody, scope);
    return {
      hirVersion: 1,
      surface: "metric",
      params: [{ name: "state", span: this.spanOf(stateParam.name) }],
      body,
      span: this.spanOf(arrow),
    };
  }

  /**
   * Lowers a wrapped dynamics/lambda/kernel bare body (see
   * `bareBodyPrefix`): `(tokens, parameters) => { <user body> }` with the
   * surface's ambient names as the wrapper's parameters. Spans are still
   * relative to the wrapped text — the caller shifts them back onto the raw
   * user body.
   *
   * An equation over one token is wrapped as `(token, parameters) => …`:
   * the function still takes the one-element tuple every equation takes,
   * and `token` is bound from it the way the module form binds its token
   * parameter.
   */
  lowerDualFormBareBody(surface: DualFormSurfaceKind): HirFunction {
    this.bareBody = true;
    const [statement, ...rest] = this.sourceFile.statements;
    if (rest.length > 0) {
      this.fail(
        rest[0]!,
        "hir:unsupported-statement",
        `${SURFACE_LABELS[surface]} code must be a single function body ending in \`return\`.`,
      );
    }
    const arrow =
      statement &&
      ts.isExpressionStatement(statement) &&
      ts.isArrowFunction(statement.expression)
        ? statement.expression
        : null;
    const arrowBody = arrow && ts.isBlock(arrow.body) ? arrow.body : null;
    if (!arrow || !arrowBody) {
      throw new LowerError({
        code: "hir:unsupported-syntax",
        message: `${SURFACE_LABELS[surface]} code must be a function body ending in \`return\`.`,
        severity: "error",
        span: { start: 0, length: Math.max(this.sourceFile.text.length, 1) },
      });
    }
    const [inputParam, parametersParam] = arrow.parameters;
    const singleToken = surface === "dynamics" && this.options.arity === 1;
    const inputName = singleToken ? "__tokens" : AMBIENT_INPUT_NAMES[surface];
    const scope: HirLoweringScope = {
      locals: new Set([inputName]),
      distributionLocals: new Set(),
      destructuredFields: new Map(),
      parameterAliases: new Map(),
      parametersName: "parameters",
      scenarioAliases: new Map(),
      scenarioName: null,
    };
    const tokenBindings = singleToken
      ? [this.tokenBinding(inputParam!, 0, inputName, scope)]
      : [];
    const body = this.withTokenBindings(
      arrow,
      tokenBindings,
      this.lowerBlock(arrowBody, scope),
    );
    return {
      hirVersion: 1,
      surface,
      params: [
        { name: inputName, span: this.spanOf(inputParam!.name) },
        { name: "parameters", span: this.spanOf(parametersParam!.name) },
      ],
      body,
      span: this.spanOf(arrow),
    };
  }

  /** The scope scenario code starts in: no locals, both ambient objects. */
  private scenarioScope(): HirLoweringScope {
    return {
      locals: new Set(),
      distributionLocals: new Set(),
      destructuredFields: new Map(),
      parameterAliases: new Map(),
      // Net parameters and scenario parameters are both ambient:
      // `parameters.<name>` / `scenario.<name>` (and destructuring from
      // either) lower to parameter reads.
      parametersName: "parameters",
      scenarioAliases: new Map(),
      scenarioName: "scenario",
    };
  }

  /**
   * Lowers a wrapped scenario surface (see `SCENARIO_CODE_PREFIX` /
   * `SCENARIO_EXPRESSION_PREFIX`): `scenario-code` takes a block body ending
   * in `return`, `scenario-expression` a single expression.
   */
  lowerScenarioModule(
    surface: "scenario-code" | "scenario-expression",
  ): HirFunction {
    const fail = (): LowerError =>
      new LowerError({
        code: "hir:unsupported-syntax",
        message:
          surface === "scenario-code"
            ? "Scenario initial-state code must be a function body ending in `return`."
            : "Scenario expressions must be a single expression.",
        severity: "error",
        span: { start: 0, length: Math.max(this.sourceFile.text.length, 1) },
      });
    const [statement, ...rest] = this.sourceFile.statements;
    const arrow =
      rest.length === 0 &&
      statement &&
      ts.isExpressionStatement(statement) &&
      ts.isArrowFunction(statement.expression)
        ? statement.expression
        : null;
    if (!arrow) {
      throw fail();
    }
    if (ts.isBlock(arrow.body) !== (surface === "scenario-code")) {
      throw fail();
    }
    const body = ts.isBlock(arrow.body)
      ? this.lowerBlock(arrow.body, this.scenarioScope())
      : this.lowerExpr(arrow.body, this.scenarioScope());
    return {
      hirVersion: 1,
      surface,
      params: [],
      body,
      span: this.spanOf(arrow),
    };
  }

  lowerModule(): HirFunction {
    // Wrapped bare-body code (metric and scenario surfaces, and the bare-body
    // form of dynamics/lambda/kernel) dispatches in `lowerTypeScriptToHir`
    // and never reaches this method.
    const constructorName = CONSTRUCTOR_NAMES[
      this.surface as DualFormSurfaceKind
    ] as string | undefined;
    if (!constructorName) {
      throw new Error(
        `Surface "${this.surface}" is lowered via its wrapped-body entry point.`,
      );
    }
    let exportAssignment: ts.ExportAssignment | undefined;

    for (const statement of this.sourceFile.statements) {
      if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
        if (exportAssignment) {
          this.fail(
            statement,
            "hir:multiple-default-exports",
            "Only one default export is allowed.",
          );
        }
        exportAssignment = statement;
      } else if (
        ts.isImportDeclaration(statement) &&
        statement.importClause?.isTypeOnly
      ) {
        // Type-only imports are erased; ignore them.
      } else {
        this.fail(
          statement,
          "hir:unsupported-statement",
          `Only \`export default ${constructorName}(...)\` is supported at the top level.`,
        );
      }
    }

    if (!exportAssignment) {
      throw new LowerError({
        code: "hir:missing-default-export",
        message: `Expected \`export default ${constructorName}(...)\`.`,
        severity: "error",
        span: { start: 0, length: Math.max(this.sourceFile.text.length, 1) },
      });
    }

    const call = exportAssignment.expression;
    if (
      !ts.isCallExpression(call) ||
      !ts.isIdentifier(call.expression) ||
      call.expression.text !== constructorName
    ) {
      this.fail(
        call,
        "hir:missing-constructor",
        `The default export must be a \`${constructorName}(...)\` call.`,
      );
    }
    if (call.arguments.length !== 1) {
      this.fail(
        call,
        "hir:constructor-arity",
        `\`${constructorName}\` expects exactly one function argument.`,
      );
    }

    const fnArg = call.arguments[0]!;
    if (!ts.isArrowFunction(fnArg) && !ts.isFunctionExpression(fnArg)) {
      this.fail(
        fnArg,
        "hir:missing-function",
        `\`${constructorName}\` expects a function argument, e.g. \`(tokens, parameters) => ...\`.`,
      );
    }

    // A dynamics module declares one parameter per coupled token
    // (`Dynamics((a, b, parameters) => …)`); every other function declares
    // its one input object. Either way the HIR function's first parameter
    // is the input: for dynamics a tuple the token parameters are bound
    // from, so the checker, analyses and emitters see one shape.
    const arity = this.surface === "dynamics" ? this.options.arity : undefined;
    if (this.surface === "dynamics" && arity === undefined) {
      throw new Error(
        "Lowering a dynamics module needs the equation's arity (LowerTypeScriptOptions.arity).",
      );
    }
    const tokenParamCount = arity ?? 1;
    // `(a, parameters)` and `(a, b)` have the same count, so a trailing
    // parameter named `parameters` is the parameters object even when the
    // count would let it be a token; a destructured one is a token
    // (`({ x, v }) => …`) unless the count says otherwise.
    const lastParameter = fnArg.parameters.at(-1);
    const declaresParameters =
      lastParameter !== undefined &&
      (fnArg.parameters.length > tokenParamCount ||
        (ts.isIdentifier(lastParameter.name) &&
          lastParameter.name.text === "parameters"));
    const declaredTokenCount =
      fnArg.parameters.length - (declaresParameters ? 1 : 0);
    if (declaredTokenCount > tokenParamCount) {
      this.fail(
        fnArg.parameters[tokenParamCount + 1]!,
        "hir:too-many-parameters",
        arity === undefined
          ? "User functions take at most two parameters (tokens and parameters)."
          : `An equation over ${arity} token(s) takes ${arity} token parameter(s) and optionally \`parameters\`.`,
      );
    }
    if (arity !== undefined && declaredTokenCount < arity) {
      const start = fnArg.getStart(this.sourceFile);
      throw new LowerError({
        code: "hir:dynamics-arity",
        message: `This equation couples ${arity} tokens, so its function takes ${arity} token parameters (and optionally \`parameters\`), got ${declaredTokenCount}.`,
        severity: "error",
        span: {
          start,
          length: Math.max(fnArg.body.getStart(this.sourceFile) - start, 1),
        },
      });
    }

    const params: HirFunction["params"] = [];
    const tokenBindings: HirLetBinding[] = [];
    const scope = this.newScope();
    const tokensName = arity === undefined ? null : "__tokens";
    if (tokensName !== null) {
      scope.locals.add(tokensName);
      params.push({ name: tokensName, span: this.spanOf(fnArg) });
    }

    for (const [index, parameter] of fnArg.parameters.entries()) {
      if (index < tokenParamCount) {
        if (tokensName === null) {
          params.push(this.bindInputParameter(parameter, "__input", scope));
          continue;
        }
        tokenBindings.push(
          this.tokenBinding(parameter, index, tokensName, scope),
        );
        continue;
      }
      if (ts.isIdentifier(parameter.name)) {
        const name = parameter.name.text;
        params.push({ name, span: this.spanOf(parameter.name) });
        scope.parametersName = name;
        continue;
      }
      if (ts.isObjectBindingPattern(parameter.name)) {
        // Destructured parameters object: the bound identifiers become
        // parameter reads.
        params.push({
          name: "__parameters",
          span: this.spanOf(parameter.name),
        });
        for (const element of parameter.name.elements) {
          const bound = this.bindingElementParts(element);
          if (bound.name !== bound.sourceName) {
            this.fail(
              element,
              "hir:destructured-parameter",
              "Renames are not supported when destructuring function parameters.",
            );
          }
          scope.parameterAliases.set(bound.name, bound.sourceName);
        }
        continue;
      }
      this.fail(
        parameter.name,
        "hir:destructured-parameter",
        "Function parameters must be plain names or object destructuring like `({ Pool }, { rate })`.",
      );
    }

    const body = this.withTokenBindings(
      fnArg,
      tokenBindings,
      ts.isBlock(fnArg.body)
        ? this.lowerBlock(fnArg.body, scope)
        : this.lowerExpr(fnArg.body, scope),
    );

    return {
      hirVersion: 1,
      surface: this.surface,
      params,
      body,
      span: this.spanOf(fnArg),
    };
  }

  /**
   * Binds the token parameter of an equation to the element at `index` of
   * the tuple `tokensName` that the function takes.
   */
  private tokenBinding(
    parameter: ts.ParameterDeclaration,
    index: number,
    tokensName: string,
    scope: HirLoweringScope,
  ): HirLetBinding {
    const bound = this.bindInputParameter(parameter, `__token${index}`, scope);
    return {
      name: bound.name,
      nameSpan: bound.span,
      value: this.make(parameter, {
        kind: "indexAccess",
        target: this.make(parameter, { kind: "localRef", name: tokensName }),
        index: this.make(parameter, {
          kind: "numberLit",
          value: index,
          raw: String(index),
        }),
      }),
    };
  }

  /**
   * `body` behind the token bindings it reads. A token the body never reads
   * gets no binding, so declaring one only to satisfy the arity is not an
   * unused binding.
   */
  private withTokenBindings(
    anchor: ts.Node,
    bindings: HirLetBinding[],
    body: HirExpr,
  ): HirExpr {
    const referenced = new Set<string>();
    walkHir(body, (node) => {
      if (node.kind === "localRef") {
        referenced.add(node.name);
      }
    });
    const used = bindings.filter((binding) => referenced.has(binding.name));
    return used.length === 0
      ? body
      : this.make(anchor, { kind: "let", bindings: used, body });
  }

  /** A scope with nothing in it: the start of a function. */
  newScope(): HirLoweringScope {
    return {
      locals: new Set(),
      distributionLocals: new Set(),
      destructuredFields: new Map(),
      parameterAliases: new Map(),
      parametersName: null,
      scenarioAliases: new Map(),
      scenarioName: null,
    };
  }

  /**
   * Binds a function's input parameter: a plain name becomes a local, and
   * an object pattern routes each destructured name to a field of the
   * synthetic local that holds the whole argument.
   */
  bindInputParameter(
    parameter: ts.ParameterDeclaration,
    syntheticName: string,
    scope: HirLoweringScope,
  ): { name: string; span: Span } {
    if (ts.isIdentifier(parameter.name)) {
      const name = parameter.name.text;
      scope.locals.add(name);
      return { name, span: this.spanOf(parameter.name) };
    }
    if (ts.isObjectBindingPattern(parameter.name)) {
      for (const element of parameter.name.elements) {
        const bound = this.bindingElementParts(element);
        if (bound.name !== bound.sourceName) {
          this.fail(
            element,
            "hir:destructured-parameter",
            "Renames are not supported when destructuring function parameters.",
          );
        }
        scope.destructuredFields.set(bound.name, syntheticName);
      }
      scope.locals.add(syntheticName);
      return { name: syntheticName, span: this.spanOf(parameter.name) };
    }
    this.fail(
      parameter.name,
      "hir:destructured-parameter",
      "Function parameters must be plain names or object destructuring like `({ Pool }, { rate })`.",
    );
  }

  /** A literal `true`/`false` positioned at `node`. */
  makeBoolLit(node: ts.Node, value: boolean): HirExpr {
    return this.make(node, { kind: "boolLit", value });
  }

  /** A literal string positioned at `node`. */
  makeStringLit(node: ts.Node, value: string): HirExpr {
    return this.make(node, { kind: "stringLit", value });
  }

  /** How the expression HIR builds a value from a statement list. */
  private readonly expressionStatements: HirStatementBuilder<HirExpr> = {
    tail: (expression, scope) => this.lowerExpr(expression, scope),
    bindings: (bindings, body, anchor) => ({
      kind: "let",
      bindings,
      body,
      id: this.nextId++,
      span: this.spanOf(anchor),
    }),
    branch: (condition, thenBranch, elseBranch, statement) => ({
      kind: "cond",
      condition,
      thenBranch,
      elseBranch,
      id: this.nextId++,
      span: this.spanOf(statement),
    }),
  };

  /** Lowers a `{ const...; if guards...; return expr; }` block. */
  private lowerBlock(block: ts.Block, outerScope: HirLoweringScope): HirExpr {
    return this.lowerBlockAs(block, outerScope, this.expressionStatements);
  }

  /** Lowers a block in a scope of its own; `builder` decides what its
   * statements build. */
  lowerBlockAs<T>(
    block: ts.Block | ts.SourceFile,
    outerScope: HirLoweringScope,
    builder: HirStatementBuilder<T>,
  ): T {
    return this.lowerStatementsAs(
      block.statements,
      childScope(outerScope),
      block,
      builder,
    );
  }

  /**
   * Lowers a statement list to a value. Supported statements: `const`
   * bindings (with object/array destructuring), guard-clause `if (cond)
   * return a;` (the remaining statements become the else branch),
   * terminating `if/else` where both branches return, and a final `return`.
   * `builder` turns that shape into a value: the expression HIR's `let` and
   * `cond` nodes, or another tree's.
   */
  private lowerStatementsAs<T>(
    statements: readonly ts.Statement[],
    scope: HirLoweringScope,
    anchor: ts.Node,
    builder: HirStatementBuilder<T>,
  ): T {
    const bindings: HirLetBinding[] = [];

    const wrapBindings = (body: T): T =>
      bindings.length === 0 ? body : builder.bindings(bindings, body, anchor);

    const failUnreachable = (statement: ts.Statement): never =>
      this.fail(
        statement,
        "hir:unreachable-code",
        "This code is unreachable — the function has already returned.",
      );

    for (const [index, statement] of statements.entries()) {
      if (ts.isVariableStatement(statement)) {
        // eslint-disable-next-line no-bitwise -- ts.NodeFlags is a bitfield
        if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
          this.fail(
            statement,
            "hir:mutable-binding",
            "`let` and `var` are not supported — use `const` (bindings are immutable).",
          );
        }
        for (const declaration of statement.declarationList.declarations) {
          bindings.push(...this.lowerDeclaration(declaration, scope));
        }
      } else if (ts.isReturnStatement(statement)) {
        if (index !== statements.length - 1) {
          failUnreachable(statements[index + 1]!);
        }
        if (!statement.expression) {
          this.fail(
            statement,
            "hir:empty-return",
            "The function must return a value.",
          );
        }
        return wrapBindings(builder.tail(statement.expression, scope));
      } else if (ts.isIfStatement(statement)) {
        const condition = this.lowerExpr(statement.expression, scope);
        const thenBranch = this.lowerBranchAs(
          statement.thenStatement,
          scope,
          builder,
        );

        if (statement.elseStatement) {
          // Both branches terminate; nothing may follow.
          if (index !== statements.length - 1) {
            failUnreachable(statements[index + 1]!);
          }
          const elseBranch = this.lowerBranchAs(
            statement.elseStatement,
            scope,
            builder,
          );
          return wrapBindings(
            builder.branch(condition, thenBranch, elseBranch, statement),
          );
        }

        // Guard clause: the remaining statements are the else branch.
        const rest = statements.slice(index + 1);
        if (rest.length === 0) {
          this.fail(
            statement,
            "hir:missing-return",
            "A guard `if` must be followed by more statements ending in `return`.",
          );
        }
        const elseBranch = this.lowerStatementsAs(
          rest,
          childScope(scope),
          rest[0]!,
          builder,
        );
        return wrapBindings(
          builder.branch(condition, thenBranch, elseBranch, statement),
        );
      } else if (
        ts.isForStatement(statement) ||
        ts.isForOfStatement(statement) ||
        ts.isForInStatement(statement) ||
        ts.isWhileStatement(statement) ||
        ts.isDoStatement(statement)
      ) {
        this.fail(
          statement,
          "hir:loop-statement",
          "Loops are not supported — use `.map(...)` over token arrays.",
        );
      } else {
        this.fail(
          statement,
          "hir:unsupported-statement",
          `Unsupported statement (${ts.SyntaxKind[statement.kind]}) — only \`const\` bindings, guard \`if\`s and a final \`return\` are supported.`,
        );
      }
    }

    this.fail(
      anchor,
      "hir:missing-return",
      "The function body must end with a `return` statement.",
    );
  }

  /** Lowers an `if` branch, which must terminate with a `return`. */
  private lowerBranchAs<T>(
    statement: ts.Statement,
    scope: HirLoweringScope,
    builder: HirStatementBuilder<T>,
  ): T {
    if (ts.isReturnStatement(statement)) {
      if (!statement.expression) {
        this.fail(
          statement,
          "hir:empty-return",
          "The function must return a value.",
        );
      }
      return builder.tail(statement.expression, scope);
    }
    if (ts.isBlock(statement)) {
      return this.lowerStatementsAs(
        statement.statements,
        childScope(scope),
        statement,
        builder,
      );
    }
    this.fail(
      statement,
      "hir:if-statement",
      "`if` branches must end with a `return` statement.",
    );
  }

  /**
   * Lowers one `const` declaration to bindings, expanding object and array
   * destructuring patterns. `const { a, b } = parameters` binds directly to
   * parameter reads.
   */
  private lowerDeclaration(
    declaration: ts.VariableDeclaration,
    scope: HirLoweringScope,
  ): HirLetBinding[] {
    if (!declaration.initializer) {
      this.fail(
        declaration,
        "hir:missing-initializer",
        "`const` bindings must have an initializer.",
      );
    }
    const initializer = declaration.initializer;
    const pattern = declaration.name;

    const registerBinding = (name: string, value: HirExpr): void => {
      shadowAsLocal(scope, name);
      if (this.isDistributionValued(value, scope)) {
        scope.distributionLocals.add(name);
      }
    };

    // Simple binding: const name = expr
    if (ts.isIdentifier(pattern)) {
      const value = this.lowerExpr(initializer, scope);
      registerBinding(pattern.text, value);
      return [{ name: pattern.text, nameSpan: this.spanOf(pattern), value }];
    }

    // Destructuring from the parameters or scenario object binds parameter
    // reads directly: const { a, b: alias } = parameters
    if (
      ts.isObjectBindingPattern(pattern) &&
      ts.isIdentifier(initializer) &&
      (initializer.text === scope.parametersName ||
        initializer.text === scope.scenarioName ||
        this.isMetricsObject(initializer, scope)) &&
      !scope.locals.has(initializer.text)
    ) {
      const kind =
        initializer.text === scope.parametersName
          ? "paramRef"
          : initializer.text === scope.scenarioName
            ? "scenarioRef"
            : "metricRef";
      const bindings: HirLetBinding[] = [];
      for (const element of pattern.elements) {
        const bound = this.bindingElementParts(element);
        const value = this.make(element, {
          kind,
          name: bound.sourceName,
        });
        registerBinding(bound.name, value);
        bindings.push({
          name: bound.name,
          nameSpan: bound.nameSpan,
          value,
        });
      }
      return bindings;
    }

    // General destructuring: bind the source once, then one binding per
    // element reading from it.
    const source = this.lowerExpr(initializer, scope);
    const bindings: HirLetBinding[] = [];
    let sourceRefName: string;
    if (source.kind === "localRef") {
      sourceRefName = source.name;
    } else {
      sourceRefName = `__destructured_${this.nextId}`;
      scope.locals.add(sourceRefName);
      bindings.push({
        name: sourceRefName,
        nameSpan: this.spanOf(pattern),
        value: source,
      });
    }

    const sourceRef = (node: ts.Node): HirExpr =>
      this.make(node, { kind: "localRef", name: sourceRefName });

    if (ts.isObjectBindingPattern(pattern)) {
      for (const element of pattern.elements) {
        const bound = this.bindingElementParts(element);
        const value = this.make(element, {
          kind: "fieldAccess",
          target: sourceRef(element),
          field: bound.sourceName,
          fieldSpan: bound.sourceSpan,
        });
        registerBinding(bound.name, value);
        bindings.push({ name: bound.name, nameSpan: bound.nameSpan, value });
      }
      return bindings;
    }

    if (ts.isArrayBindingPattern(pattern)) {
      for (const [elementIndex, element] of pattern.elements.entries()) {
        if (ts.isOmittedExpression(element)) {
          continue;
        }
        if (
          element.dotDotDotToken ||
          element.initializer ||
          !ts.isIdentifier(element.name)
        ) {
          this.fail(
            element,
            "hir:destructured-binding",
            "Only simple array destructuring like `const [a, b] = ...` is supported.",
          );
        }
        const index = this.make(element, {
          kind: "numberLit",
          value: elementIndex,
          raw: String(elementIndex),
        });
        const value = this.make(element, {
          kind: "indexAccess",
          target: sourceRef(element),
          index,
        });
        registerBinding(element.name.text, value);
        bindings.push({
          name: element.name.text,
          nameSpan: this.spanOf(element.name),
          value,
        });
      }
      return bindings;
    }

    this.fail(
      pattern,
      "hir:destructured-binding",
      "Unsupported binding pattern.",
    );
  }

  /** Extracts (boundName, sourceProperty) from an object binding element,
   * supporting renames (`{ a: alias }`). */
  private bindingElementParts(element: ts.BindingElement): {
    name: string;
    nameSpan: Span;
    sourceName: string;
    sourceSpan: Span;
  } {
    if (
      element.dotDotDotToken ||
      element.initializer ||
      !ts.isIdentifier(element.name)
    ) {
      this.fail(
        element,
        "hir:destructured-binding",
        "Only simple destructuring like `{ a, b }` or `{ a: alias }` is supported (no defaults, rest or nesting).",
      );
    }
    if (element.propertyName !== undefined) {
      if (
        !ts.isIdentifier(element.propertyName) &&
        !ts.isStringLiteralLike(element.propertyName)
      ) {
        this.fail(
          element.propertyName,
          "hir:destructured-binding",
          "Computed keys are not supported in destructuring.",
        );
      }
      return {
        name: element.name.text,
        nameSpan: this.spanOf(element.name),
        sourceName: element.propertyName.text,
        sourceSpan: this.spanOf(element.propertyName),
      };
    }
    return {
      name: element.name.text,
      nameSpan: this.spanOf(element.name),
      sourceName: element.name.text,
      sourceSpan: this.spanOf(element.name),
    };
  }

  lowerExpr(node: ts.Expression, scope: HirLoweringScope): HirExpr {
    // Unwrap constructs that are transparent at runtime.
    if (ts.isParenthesizedExpression(node)) {
      return this.lowerExpr(node.expression, scope);
    }
    if (
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      return this.lowerExpr(node.expression, scope);
    }

    if (this.surface === "visualizer") {
      if (node.kind === ts.SyntaxKind.NullKeyword) {
        return this.make(node, { kind: "nullLit" });
      }
      if (ts.isTemplateExpression(node)) {
        return this.make(node, {
          kind: "templateLit",
          quasis: [
            node.head.text,
            ...node.templateSpans.map((span) => span.literal.text),
          ],
          expressions: node.templateSpans.map((span) =>
            this.lowerExpr(span.expression, scope),
          ),
        });
      }
      if (
        ts.isJsxElement(node) ||
        ts.isJsxSelfClosingElement(node) ||
        ts.isJsxFragment(node)
      ) {
        // The view HIR lowers elements where they can be drawn; in a value
        // position there is nothing to draw them into.
        this.fail(
          node,
          "hir:unsupported-syntax",
          "An element can only be drawn as a child of another element or as the picture the visualizer returns, not used as a value.",
        );
      }
    }

    if (ts.isNumericLiteral(node)) {
      return this.make(node, {
        kind: "numberLit",
        value: Number(node.text),
        raw: node.getText(this.sourceFile),
      });
    }
    if (node.kind === ts.SyntaxKind.TrueKeyword) {
      return this.make(node, { kind: "boolLit", value: true });
    }
    if (node.kind === ts.SyntaxKind.FalseKeyword) {
      return this.make(node, { kind: "boolLit", value: false });
    }
    if (ts.isIdentifier(node)) {
      return this.lowerIdentifier(node, scope);
    }
    if (ts.isPrefixUnaryExpression(node)) {
      return this.lowerUnary(node, scope);
    }
    if (ts.isBinaryExpression(node)) {
      const op = BINARY_OPS[node.operatorToken.kind];
      if (!op) {
        this.fail(
          node.operatorToken,
          "hir:unsupported-operator",
          `Unsupported operator \`${node.operatorToken.getText(this.sourceFile)}\`.`,
        );
      }
      return this.make(node, {
        kind: "binary",
        op,
        left: this.lowerExpr(node.left, scope),
        right: this.lowerExpr(node.right, scope),
      });
    }
    if (ts.isConditionalExpression(node)) {
      return this.make(node, {
        kind: "cond",
        condition: this.lowerExpr(node.condition, scope),
        thenBranch: this.lowerExpr(node.whenTrue, scope),
        elseBranch: this.lowerExpr(node.whenFalse, scope),
      });
    }
    if (ts.isPropertyAccessExpression(node)) {
      return this.lowerPropertyAccess(node, scope);
    }
    if (ts.isElementAccessExpression(node)) {
      const argument = node.argumentExpression;
      if (
        ts.isStringLiteralLike(argument) &&
        this.isMetricsObject(node.expression, scope)
      ) {
        return this.make(node, { kind: "metricRef", name: argument.text });
      }
      if (ts.isStringLiteralLike(argument)) {
        return this.make(node, {
          kind: "fieldAccess",
          target: this.lowerExpr(node.expression, scope),
          field: argument.text,
          fieldSpan: this.spanOf(argument),
        });
      }
      return this.make(node, {
        kind: "indexAccess",
        target: this.lowerExpr(node.expression, scope),
        index: this.lowerExpr(argument, scope),
      });
    }
    if (ts.isCallExpression(node)) {
      return this.lowerCall(node, scope);
    }
    if (ts.isObjectLiteralExpression(node)) {
      return this.lowerObjectLiteral(node, scope);
    }
    if (ts.isArrayLiteralExpression(node)) {
      const elements: HirExpr[] = [];
      for (const element of node.elements) {
        if (ts.isSpreadElement(element)) {
          this.fail(
            element,
            "hir:spread",
            "Spread elements are not supported yet — list tokens explicitly.",
          );
        }
        elements.push(this.lowerExpr(element, scope));
      }
      return this.make(node, { kind: "arrayLit", elements });
    }
    if (ts.isStringLiteralLike(node)) {
      return this.make(node, { kind: "stringLit", value: node.text });
    }

    this.fail(
      node,
      "hir:unsupported-syntax",
      `Unsupported syntax (${ts.SyntaxKind[node.kind]}).`,
    );
  }

  /**
   * Whether `node` names the ambient `metrics` object: metric, lambda and
   * kernel code read the model's metrics through it, unless a local of the
   * same name hides it.
   */
  private isMetricsObject(node: ts.Node, scope: HirLoweringScope): boolean {
    return (
      ts.isIdentifier(node) &&
      node.text === METRICS_OBJECT_NAME &&
      METRIC_READING_SURFACES.has(this.surface) &&
      !scope.locals.has(METRICS_OBJECT_NAME)
    );
  }

  private lowerIdentifier(
    node: ts.Identifier,
    scope: HirLoweringScope,
  ): HirExpr {
    const name = node.text;
    if (name === "Infinity") {
      return this.make(node, { kind: "constant", name: "Infinity" });
    }
    if (name === "NaN") {
      return this.make(node, { kind: "constant", name: "NaN" });
    }
    if (
      name === "undefined" &&
      this.surface === "visualizer" &&
      !scope.locals.has(name)
    ) {
      return this.make(node, { kind: "nullLit" });
    }
    const destructuredBase = scope.destructuredFields.get(name);
    if (destructuredBase !== undefined) {
      const target = this.make(node, {
        kind: "localRef",
        name: destructuredBase,
      });
      return this.make(node, {
        kind: "fieldAccess",
        target,
        field: name,
        fieldSpan: this.spanOf(node),
      });
    }
    const aliasedParameter = scope.parameterAliases.get(name);
    if (aliasedParameter !== undefined) {
      return this.make(node, { kind: "paramRef", name: aliasedParameter });
    }
    const aliasedScenarioParameter = scope.scenarioAliases.get(name);
    if (aliasedScenarioParameter !== undefined) {
      return this.make(node, {
        kind: "scenarioRef",
        name: aliasedScenarioParameter,
      });
    }
    if (scope.locals.has(name)) {
      return this.make(node, { kind: "localRef", name });
    }
    if (name === METRICS_OBJECT_NAME && this.surface === "dynamics") {
      this.fail(
        node,
        "hir:metrics-in-dynamics",
        "Metrics are not available in a differential equation: they read the whole net at one instant.",
      );
    }
    if (
      name === scope.parametersName ||
      name === scope.scenarioName ||
      this.isMetricsObject(node, scope)
    ) {
      this.fail(
        node,
        "hir:bare-parameters-object",
        `The ${name} object can only be used via property access, e.g. \`${name}.rate\`.`,
      );
    }
    this.fail(
      node,
      "hir:unknown-identifier",
      `Unknown identifier \`${name}\`.${this.otherInputNameHint(name)}`,
    );
  }

  /**
   * The sentence added to an unknown `token` or `tokens` in a bare dynamics
   * body: the name an equation of that arity reads its input by. Empty for
   * any other name, and for the module form.
   */
  private otherInputNameHint(name: string): string {
    const { arity } = this.options;
    if (!this.bareBody || this.surface !== "dynamics" || arity === undefined) {
      return "";
    }
    if (arity === 1 && name === AMBIENT_INPUT_NAMES.dynamics) {
      return ` An equation over one token reads it as \`${SINGLE_TOKEN_INPUT_NAME}\`.`;
    }
    if (arity > 1 && name === SINGLE_TOKEN_INPUT_NAME) {
      return ` An equation over several tokens reads them as \`${AMBIENT_INPUT_NAMES.dynamics}\`.`;
    }
    return "";
  }

  private lowerUnary(
    node: ts.PrefixUnaryExpression,
    scope: HirLoweringScope,
  ): HirExpr {
    const op =
      node.operator === ts.SyntaxKind.MinusToken
        ? "-"
        : node.operator === ts.SyntaxKind.PlusToken
          ? "+"
          : node.operator === ts.SyntaxKind.ExclamationToken
            ? "!"
            : null;
    if (!op) {
      this.fail(
        node,
        "hir:unsupported-operator",
        "Unsupported unary operator.",
      );
    }
    // Fold `-1` style negated literals so raw text is preserved.
    if (op === "-" && ts.isNumericLiteral(node.operand)) {
      return this.make(node, {
        kind: "numberLit",
        value: -Number(node.operand.text),
        raw: node.getText(this.sourceFile),
      });
    }
    return this.make(node, {
      kind: "unary",
      op,
      operand: this.lowerExpr(node.operand, scope),
    });
  }

  private lowerPropertyAccess(
    node: ts.PropertyAccessExpression,
    scope: HirLoweringScope,
  ): HirExpr {
    const property = node.name.text;

    if (ts.isIdentifier(node.expression)) {
      const objectName = node.expression.text;

      if (objectName === "Math") {
        if (MATH_CONSTANTS.has(property)) {
          return this.make(node, {
            kind: "constant",
            name: property as "PI" | "E",
          });
        }
        this.fail(
          node,
          "hir:math-reference",
          `\`Math.${property}\` can only be used as a function call.`,
        );
      }

      if (objectName === "Number") {
        if (property === "POSITIVE_INFINITY") {
          return this.make(node, { kind: "constant", name: "Infinity" });
        }
        if (property === "NaN") {
          return this.make(node, { kind: "constant", name: "NaN" });
        }
        this.fail(
          node,
          "hir:unsupported-syntax",
          `\`Number.${property}\` is not supported.`,
        );
      }

      if (
        objectName === scope.parametersName &&
        !scope.locals.has(objectName)
      ) {
        return this.make(node, { kind: "paramRef", name: property });
      }

      if (objectName === scope.scenarioName && !scope.locals.has(objectName)) {
        return this.make(node, { kind: "scenarioRef", name: property });
      }

      if (this.isMetricsObject(node.expression, scope)) {
        return this.make(node, { kind: "metricRef", name: property });
      }
    }

    if (property === "length") {
      return this.make(node, {
        kind: "length",
        target: this.lowerExpr(node.expression, scope),
      });
    }

    return this.make(node, {
      kind: "fieldAccess",
      target: this.lowerExpr(node.expression, scope),
      field: property,
      fieldSpan: this.spanOf(node.name),
    });
  }

  private isScenarioSurface(): boolean {
    return (
      this.surface === "scenario-expression" || this.surface === "scenario-code"
    );
  }

  private lowerCall(node: ts.CallExpression, scope: HirLoweringScope): HirExpr {
    const callee = node.expression;

    // range(...) — the scenario helper (Python-style, end-exclusive).
    if (
      this.isScenarioSurface() &&
      ts.isIdentifier(callee) &&
      callee.text === "range" &&
      !scope.locals.has("range")
    ) {
      if (node.arguments.length < 1 || node.arguments.length > 3) {
        this.fail(
          node,
          "hir:range-arity",
          "`range(...)` takes 1 to 3 numeric arguments.",
        );
      }
      return this.make(node, {
        kind: "rangeCall",
        args: node.arguments.map((argument) => this.lowerExpr(argument, scope)),
      });
    }

    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;

      // Array.from({ length: n }, callback?) — desugared to
      // `range(n).map(callback)`. The callback's element parameter is the
      // index (JavaScript would pass `undefined`), so callbacks that ignore
      // it behave identically.
      if (
        this.isScenarioSurface() &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Array" &&
        method === "from"
      ) {
        return this.lowerArrayFrom(node, scope);
      }

      // Math.fn(...)
      if (
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Math"
      ) {
        if (!(HIR_MATH_FNS as readonly string[]).includes(method)) {
          this.fail(
            callee.name,
            "hir:unknown-math-function",
            `\`Math.${method}\` is not supported.`,
          );
        }
        return this.make(node, {
          kind: "mathCall",
          fn: method as HirMathFn,
          args: node.arguments.map((argument) =>
            this.lowerExpr(argument, scope),
          ),
        });
      }

      // Uuid.generate() / Uuid.from(value)
      if (
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Uuid"
      ) {
        if (method === "generate") {
          if (node.arguments.length !== 0) {
            this.fail(
              node,
              "hir:uuid-arity",
              "`Uuid.generate()` takes no arguments.",
            );
          }
          return this.make(node, { kind: "uuidGenerate" });
        }
        if (method === "from") {
          if (node.arguments.length !== 1) {
            this.fail(
              node,
              "hir:uuid-arity",
              "`Uuid.from(value)` takes exactly one argument.",
            );
          }
          return this.make(node, {
            kind: "uuidFrom",
            operand: this.lowerExpr(node.arguments[0]!, scope),
          });
        }
        this.fail(
          callee.name,
          "hir:unknown-uuid-helper",
          `Unknown helper \`Uuid.${method}\` — expected \`generate\` or \`from\`.`,
        );
      }

      // Distribution.Gaussian(...) / Uniform / Lognormal
      if (
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Distribution"
      ) {
        const dist = DISTRIBUTION_FACTORIES[method];
        if (!dist) {
          this.fail(
            callee.name,
            "hir:unknown-distribution",
            `Unknown distribution \`Distribution.${method}\` — expected Gaussian, Uniform or Lognormal.`,
          );
        }
        return this.make(node, {
          kind: "distribution",
          dist,
          args: node.arguments.map((argument) =>
            this.lowerExpr(argument, scope),
          ),
        });
      }

      if (this.surface === "visualizer") {
        // <expr>.slice(start?, end?)
        if (method === "slice") {
          if (node.arguments.length > 2) {
            this.fail(
              node,
              "hir:slice-arity",
              "`.slice(...)` takes at most a start and an end.",
            );
          }
          const [start, end] = node.arguments;
          return this.make(node, {
            kind: "arraySlice",
            target: this.lowerExpr(callee.expression, scope),
            start: start ? this.lowerExpr(start, scope) : undefined,
            end: end ? this.lowerExpr(end, scope) : undefined,
          });
        }
        // <expr>.filter((element, index?) => boolean)
        if (method === "filter") {
          if (node.arguments.length !== 1) {
            this.fail(
              node,
              "hir:filter-callback",
              "`.filter(...)` expects exactly one callback argument.",
            );
          }
          const callback = node.arguments[0]!;
          if (
            !ts.isArrowFunction(callback) &&
            !ts.isFunctionExpression(callback)
          ) {
            this.fail(
              callback,
              "hir:filter-callback",
              "`.filter(...)` expects an inline function, e.g. `.filter((token) => token.x > 0)`.",
            );
          }
          return this.lowerInlineCallbackMap(
            node,
            this.lowerExpr(callee.expression, scope),
            callback,
            scope,
            "arrayFilter",
          );
        }
        // <number>.toFixed(digits?)
        if (method === "toFixed") {
          if (node.arguments.length > 1) {
            this.fail(
              node,
              "hir:to-fixed-arity",
              "`.toFixed(...)` takes at most the number of digits.",
            );
          }
          const [digits] = node.arguments;
          return this.make(node, {
            kind: "numberFormat",
            target: this.lowerExpr(callee.expression, scope),
            digits: digits ? this.lowerExpr(digits, scope) : undefined,
          });
        }
      }

      // <expr>.map(...)
      if (method === "map") {
        return this.lowerMapCall(node, callee, scope);
      }

      // <expr>.reduce((acc, element, index?) => ..., initial)
      if (method === "reduce") {
        return this.lowerReduceCall(node, callee, scope);
      }

      // <expr>.concat(other)
      if (method === "concat") {
        if (node.arguments.length !== 1) {
          this.fail(
            node,
            "hir:concat-arity",
            "`.concat(...)` takes exactly one array argument.",
          );
        }
        return this.make(node, {
          kind: "arrayConcat",
          left: this.lowerExpr(callee.expression, scope),
          right: this.lowerExpr(node.arguments[0]!, scope),
        });
      }

      // String predicates: <expr>.startsWith(arg) etc.
      if ((HIR_STRING_FNS as readonly string[]).includes(method)) {
        if (node.arguments.length !== 1) {
          this.fail(
            node,
            "hir:string-call-arity",
            `\`.${method}(...)\` takes exactly one argument.`,
          );
        }
        return this.make(node, {
          kind: "stringCall",
          fn: method as (typeof HIR_STRING_FNS)[number],
          target: this.lowerExpr(callee.expression, scope),
          argument: this.lowerExpr(node.arguments[0]!, scope),
        });
      }
    }

    this.fail(
      node,
      "hir:unsupported-call",
      this.surface === "visualizer"
        ? "Only `Math.*`, `.map(...)`, `.filter(...)`, `.slice(...)`, `.reduce(...)` and `.toFixed(...)` calls are available in a visualizer; hooks and other functions cannot run here."
        : "Only `Math.*`, `Distribution.*`, `.map(...)`, `.reduce(...)` and `.concat(...)` calls are supported.",
    );
  }

  /**
   * Lowers `Array.from({ length: n }, callback?)` to a `rangeCall` (plus an
   * `arrayMap` when a callback is given). Only the `{ length }` array-like
   * form is supported; the callback's element parameter receives the index.
   */
  private lowerArrayFrom(
    node: ts.CallExpression,
    scope: HirLoweringScope,
  ): HirExpr {
    if (node.arguments.length < 1 || node.arguments.length > 2) {
      this.fail(
        node,
        "hir:unsupported-call",
        "`Array.from(...)` takes `{ length: n }` and an optional callback.",
      );
    }
    const lengthArg = node.arguments[0]!;
    let lengthExpr: ts.Expression | null = null;
    if (ts.isObjectLiteralExpression(lengthArg)) {
      const [property, ...restProperties] = lengthArg.properties;
      if (property && restProperties.length === 0) {
        if (
          ts.isPropertyAssignment(property) &&
          ts.isIdentifier(property.name) &&
          property.name.text === "length"
        ) {
          lengthExpr = property.initializer;
        } else if (
          ts.isShorthandPropertyAssignment(property) &&
          property.name.text === "length"
        ) {
          lengthExpr = property.name;
        }
      }
    }
    if (!lengthExpr) {
      this.fail(
        lengthArg,
        "hir:unsupported-call",
        "`Array.from(...)` only supports the `{ length: n }` form — or use `range(n)`.",
      );
    }
    // JavaScript's `Array.from` truncates the length toward zero
    // (`ToLength`), while `range` is end-exclusive over the raw value:
    // `range(2.7)` has 3 elements where `Array.from({ length: 2.7 })` has 2.
    // Truncating preserves the JavaScript element count.
    const truncatedLength = this.make(lengthExpr, {
      kind: "mathCall",
      fn: "trunc",
      args: [this.lowerExpr(lengthExpr, scope)],
    });
    const rangeExpr = this.make(node, {
      kind: "rangeCall",
      args: [truncatedLength],
    });

    const callback = node.arguments[1];
    if (!callback) {
      return rangeExpr;
    }
    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) {
      this.fail(
        callback,
        "hir:map-callback",
        "`Array.from(...)` expects an inline function callback.",
      );
    }
    return this.lowerInlineCallbackMap(node, rangeExpr, callback, scope);
  }

  private lowerReduceCall(
    node: ts.CallExpression,
    callee: ts.PropertyAccessExpression,
    scope: HirLoweringScope,
  ): HirExpr {
    if (node.arguments.length !== 2) {
      this.fail(
        node,
        "hir:reduce-arity",
        "`.reduce(...)` expects exactly two arguments: a callback and an initial value.",
      );
    }
    const target = this.lowerExpr(callee.expression, scope);
    const callback = node.arguments[0]!;
    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) {
      this.fail(
        callback,
        "hir:map-callback",
        "`.reduce(...)` expects an inline function, e.g. `.reduce((sum, token) => sum + token.x, 0)`.",
      );
    }
    if (callback.parameters.length < 2 || callback.parameters.length > 3) {
      this.fail(
        callback,
        "hir:reduce-arity",
        "`.reduce(...)` callbacks take (accumulator, element) or (accumulator, element, index).",
      );
    }

    const bodyScope = childScope(scope);
    const bindParam = (
      parameter: ts.ParameterDeclaration,
    ): { name: string; span: Span } => {
      if (!ts.isIdentifier(parameter.name)) {
        this.fail(
          parameter.name,
          "hir:destructured-binding",
          "`.reduce(...)` callback parameters must be plain names.",
        );
      }
      const bound = {
        name: parameter.name.text,
        span: this.spanOf(parameter.name),
      };
      shadowAsLocal(bodyScope, bound.name);
      return bound;
    };

    const accParam = bindParam(callback.parameters[0]!);
    const param = bindParam(callback.parameters[1]!);
    const indexParam = callback.parameters[2]
      ? bindParam(callback.parameters[2])
      : undefined;

    // The initial value is evaluated in the outer scope.
    const initial = this.lowerExpr(node.arguments[1]!, scope);

    const body = ts.isBlock(callback.body)
      ? this.lowerBlock(callback.body, bodyScope)
      : this.lowerExpr(callback.body, bodyScope);

    return this.make(node, {
      kind: "arrayReduce",
      target,
      accParam,
      param,
      indexParam,
      body,
      initial,
    });
  }

  private lowerMapCall(
    node: ts.CallExpression,
    callee: ts.PropertyAccessExpression,
    scope: HirLoweringScope,
  ): HirExpr {
    if (node.arguments.length !== 1) {
      this.fail(
        node,
        "hir:map-arity",
        "`.map(...)` expects exactly one callback argument.",
      );
    }
    const target = this.lowerExpr(callee.expression, scope);
    const callback = node.arguments[0]!;

    if (this.isDistributionValued(target, scope)) {
      return this.lowerDistributionMap(node, target, callback, scope);
    }

    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) {
      this.fail(
        callback,
        "hir:map-callback",
        "`.map(...)` expects an inline function, e.g. `.map((token) => ...)`.",
      );
    }
    return this.lowerInlineCallbackMap(node, target, callback, scope);
  }

  /** Lowers an inline `(element, index?) => body` callback into an
   * `arrayMap` (or, for `.filter(...)`, an `arrayFilter`) over `target`,
   * shared by `.map(...)`, `.filter(...)` and `Array.from`. */
  private lowerInlineCallbackMap(
    node: ts.CallExpression,
    target: HirExpr,
    callback: ts.ArrowFunction | ts.FunctionExpression,
    scope: HirLoweringScope,
    kind: "arrayMap" | "arrayFilter" = "arrayMap",
  ): HirExpr {
    const { param, indexParam, bodyScope } = this.lowerCallbackParameters(
      callback,
      scope,
    );
    const body = ts.isBlock(callback.body)
      ? this.lowerBlock(callback.body, bodyScope)
      : this.lowerExpr(callback.body, bodyScope);

    return this.make(node, {
      kind,
      target,
      param,
      indexParam,
      body,
    });
  }

  /**
   * Binds an inline `(element, index?) => …` callback's parameters in a
   * scope of its own: a plain element name becomes a local, an object
   * pattern routes its names to the synthetic element local.
   */
  lowerCallbackParameters(
    callback: ts.ArrowFunction | ts.FunctionExpression,
    scope: HirLoweringScope,
  ): {
    param: { name: string; span: Span };
    indexParam: { name: string; span: Span } | undefined;
    bodyScope: HirLoweringScope;
  } {
    if (callback.parameters.length > 2) {
      this.fail(
        callback.parameters[2]!,
        "hir:map-arity",
        "`.map(...)` callbacks take at most (element, index).",
      );
    }

    const bodyScope = childScope(scope);
    let param: { name: string; span: Span };

    const firstParam = callback.parameters[0];
    if (!firstParam) {
      param = { name: "__element", span: this.spanOf(callback) };
    } else if (ts.isIdentifier(firstParam.name)) {
      param = {
        name: firstParam.name.text,
        span: this.spanOf(firstParam.name),
      };
      shadowAsLocal(bodyScope, param.name);
    } else if (ts.isObjectBindingPattern(firstParam.name)) {
      param = { name: "__element", span: this.spanOf(firstParam.name) };
      for (const element of firstParam.name.elements) {
        if (
          element.dotDotDotToken ||
          element.propertyName !== undefined ||
          !ts.isIdentifier(element.name)
        ) {
          this.fail(
            element,
            "hir:destructured-binding",
            "Only simple destructuring like `({ x, y })` is supported in `.map(...)` callbacks.",
          );
        }
        bodyScope.destructuredFields.set(element.name.text, param.name);
        bodyScope.locals.delete(element.name.text);
        bodyScope.distributionLocals.delete(element.name.text);
      }
      bodyScope.locals.add(param.name);
    } else {
      this.fail(
        firstParam.name,
        "hir:destructured-binding",
        "Array destructuring is not supported in `.map(...)` callbacks.",
      );
    }

    let indexParam: { name: string; span: Span } | undefined;
    const secondParam = callback.parameters[1];
    if (secondParam) {
      if (!ts.isIdentifier(secondParam.name)) {
        this.fail(
          secondParam.name,
          "hir:destructured-binding",
          "The `.map(...)` index parameter must be a plain name.",
        );
      }
      indexParam = {
        name: secondParam.name.text,
        span: this.spanOf(secondParam.name),
      };
      shadowAsLocal(bodyScope, indexParam.name);
    }

    return { param, indexParam, bodyScope };
  }

  private lowerDistributionMap(
    node: ts.CallExpression,
    base: HirExpr,
    callback: ts.Expression,
    scope: HirLoweringScope,
  ): HirExpr {
    // `dist.map(Math.cos)` — expand the function reference to a callback.
    if (
      ts.isPropertyAccessExpression(callback) &&
      ts.isIdentifier(callback.expression) &&
      callback.expression.text === "Math"
    ) {
      const method = callback.name.text;
      if (!(HIR_MATH_FNS as readonly string[]).includes(method)) {
        this.fail(
          callback.name,
          "hir:unknown-math-function",
          `\`Math.${method}\` is not supported.`,
        );
      }
      const paramName = "__sample";
      const argRef = this.make(callback, {
        kind: "localRef",
        name: paramName,
      });
      const body = this.make(callback, {
        kind: "mathCall",
        fn: method as HirMathFn,
        args: [argRef],
      });
      return this.make(node, {
        kind: "distributionMap",
        base,
        param: { name: paramName, span: this.spanOf(callback) },
        body,
      });
    }

    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) {
      this.fail(
        callback,
        "hir:map-callback",
        "Distribution `.map(...)` expects an inline function or a `Math.*` reference.",
      );
    }
    if (callback.parameters.length !== 1) {
      this.fail(
        callback,
        "hir:map-arity",
        "Distribution `.map(...)` callbacks take exactly one parameter (the sampled value).",
      );
    }
    const parameter = callback.parameters[0]!;
    if (!ts.isIdentifier(parameter.name)) {
      this.fail(
        parameter.name,
        "hir:destructured-binding",
        "Distribution `.map(...)` parameters must be plain names.",
      );
    }

    const bodyScope = childScope(scope);
    const paramName = parameter.name.text;
    shadowAsLocal(bodyScope, paramName);

    const body = ts.isBlock(callback.body)
      ? this.lowerBlock(callback.body, bodyScope)
      : this.lowerExpr(callback.body, bodyScope);

    return this.make(node, {
      kind: "distributionMap",
      base,
      param: { name: paramName, span: this.spanOf(parameter.name) },
      body,
    });
  }

  private lowerObjectLiteral(
    node: ts.ObjectLiteralExpression,
    scope: HirLoweringScope,
  ): HirExpr {
    const entries: { key: string; keySpan: Span; value: HirExpr }[] = [];
    for (const property of node.properties) {
      if (ts.isPropertyAssignment(property)) {
        const name = property.name;
        if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
          entries.push({
            key: name.text,
            keySpan: this.spanOf(name),
            value: this.lowerExpr(property.initializer, scope),
          });
        } else {
          this.fail(
            name,
            "hir:computed-key",
            "Computed object keys are not supported.",
          );
        }
      } else if (ts.isShorthandPropertyAssignment(property)) {
        entries.push({
          key: property.name.text,
          keySpan: this.spanOf(property.name),
          value: this.lowerIdentifier(property.name, scope),
        });
      } else if (ts.isSpreadAssignment(property)) {
        this.fail(
          property,
          "hir:spread",
          "Object spread is not supported yet — list attributes explicitly.",
        );
      } else {
        this.fail(
          property,
          "hir:unsupported-syntax",
          "Only `key: value` entries are supported in object literals.",
        );
      }
    }
    return this.make(node, { kind: "recordLit", entries });
  }

  /**
   * Conservative distribution-ness test, used to disambiguate `.map(...)`
   * between array comprehensions and derived distributions.
   */
  private isDistributionValued(
    expr: HirExpr,
    scope: HirLoweringScope,
  ): boolean {
    switch (expr.kind) {
      case "distribution":
      case "distributionMap":
        return true;
      case "localRef":
        return scope.distributionLocals.has(expr.name);
      case "cond":
        return (
          this.isDistributionValued(expr.thenBranch, scope) ||
          this.isDistributionValued(expr.elseBranch, scope)
        );
      case "let":
        return this.isDistributionValued(expr.body, scope);
      default:
        return false;
    }
  }
}

/**
 * Shifts a span from wrapped-source coordinates back onto the raw user body:
 * subtracts the wrapper prefix length and clamps the result into
 * `[0, codeLength]` (spans covering the synthetic prefix/suffix collapse to
 * the nearest edge of the user text).
 */
function shiftWrappedSpan(
  span: Span,
  codeLength: number,
  prefixLength: number,
): void {
  const start = Math.min(Math.max(0, span.start - prefixLength), codeLength);
  const end = Math.min(
    Math.max(start, span.start + span.length - prefixLength),
    codeLength,
  );
  // eslint-disable-next-line no-param-reassign -- in-place span rebasing over freshly-built nodes is the point of this helper
  span.start = start;
  // eslint-disable-next-line no-param-reassign -- see above
  span.length = end - start;
}

/** Shifts every span in a lowered wrapped-body function (nodes, binding
 * names, record keys, callback params, fn/params spans) onto the raw user
 * body. */
function shiftWrappedFunctionSpans(
  fn: HirFunction,
  codeLength: number,
  prefixLength: number,
): void {
  shiftWrappedSpan(fn.span, codeLength, prefixLength);
  for (const param of fn.params) {
    shiftWrappedSpan(param.span, codeLength, prefixLength);
  }
  walkHir(fn.body, (node) => {
    shiftWrappedSpan(node.span, codeLength, prefixLength);
    switch (node.kind) {
      case "fieldAccess":
        shiftWrappedSpan(node.fieldSpan, codeLength, prefixLength);
        break;
      case "let":
        for (const binding of node.bindings) {
          shiftWrappedSpan(binding.nameSpan, codeLength, prefixLength);
        }
        break;
      case "recordLit":
        for (const entry of node.entries) {
          shiftWrappedSpan(entry.keySpan, codeLength, prefixLength);
        }
        break;
      case "arrayMap":
        shiftWrappedSpan(node.param.span, codeLength, prefixLength);
        if (node.indexParam) {
          shiftWrappedSpan(node.indexParam.span, codeLength, prefixLength);
        }
        break;
      case "arrayReduce":
        shiftWrappedSpan(node.accParam.span, codeLength, prefixLength);
        shiftWrappedSpan(node.param.span, codeLength, prefixLength);
        if (node.indexParam) {
          shiftWrappedSpan(node.indexParam.span, codeLength, prefixLength);
        }
        break;
      case "distributionMap":
        shiftWrappedSpan(node.param.span, codeLength, prefixLength);
        break;
      default:
        break;
    }
  });
}

export function parseErrorDiagnostics(
  sourceFile: ts.SourceFile,
): HirDiagnostic[] | null {
  // `parseDiagnostics` is not part of the public API but has been stable
  // across TypeScript versions.
  const parseDiagnostics = (
    sourceFile as ts.SourceFile & {
      parseDiagnostics?: ts.DiagnosticWithLocation[];
    }
  ).parseDiagnostics;
  if (!parseDiagnostics || parseDiagnostics.length === 0) {
    return null;
  }
  return parseDiagnostics.slice(0, 3).map((diagnostic) => ({
    code: "hir:parse-error",
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
    severity: "error" as const,
    span: {
      start: diagnostic.start,
      length: Math.max(diagnostic.length, 1),
    },
  }));
}

/**
 * Runs `lower` with an expression lowering for `surface` over `sourceFile`,
 * turning the first failure into a diagnostic. A surface with a tree of its
 * own (the view HIR) lowers through this.
 */
export function lowerWithExpressions<T>(
  sourceFile: ts.SourceFile,
  surface: HirSurfaceKind,
  lower: (lowering: HirExpressionLowering) => T,
): { ok: true; value: T } | { ok: false; diagnostics: HirDiagnostic[] } {
  try {
    return { ok: true, value: lower(new Lowering(sourceFile, surface)) };
  } catch (error) {
    if (error instanceof LowerError) {
      return { ok: false, diagnostics: [error.diagnostic] };
    }
    throw error;
  }
}

/**
 * Lowers a wrapped bare-body surface (metric or scenario). The body is
 * wrapped in `prefix`/`suffix` for parsing; all spans in the result
 * (including diagnostics) are shifted back so they are relative to the raw
 * user text.
 */
function lowerWrappedBodyToHir(
  code: string,
  surface: HirSurfaceKind,
  prefix: string,
  suffix: string,
  lower: (lowering: Lowering) => HirFunction,
  options: LowerTypeScriptOptions = {},
): LowerTypeScriptResult {
  const wrapped = prefix + code + suffix;
  const sourceFile = ts.createSourceFile(
    "user-code.ts",
    wrapped,
    ts.ScriptTarget.ES2020,
    /* setParentNodes */ true,
  );

  const shiftDiagnostic = (diagnostic: HirDiagnostic): HirDiagnostic => {
    const span = { ...diagnostic.span };
    shiftWrappedSpan(span, code.length, prefix.length);
    return { ...diagnostic, span };
  };

  const parseErrors = parseErrorDiagnostics(sourceFile);
  if (parseErrors) {
    return { ok: false, diagnostics: parseErrors.map(shiftDiagnostic) };
  }

  try {
    const fn = lower(new Lowering(sourceFile, surface, options));
    shiftWrappedFunctionSpans(fn, code.length, prefix.length);
    return { ok: true, fn, diagnostics: [] };
  } catch (error) {
    if (error instanceof LowerError) {
      return { ok: false, diagnostics: [shiftDiagnostic(error.diagnostic)] };
    }
    throw error;
  }
}

/** Parsing wrapper for the bare-body form of a dynamics/lambda/kernel
 * surface: the ambient names become the wrapper arrow's parameters. */
function bareBodyPrefix(
  surface: DualFormSurfaceKind,
  arity: number | undefined,
): string {
  const inputName =
    surface === "dynamics"
      ? dynamicsInputName(arity)
      : AMBIENT_INPUT_NAMES[surface];
  return `(${inputName}, parameters) => {\n`;
}

const BARE_BODY_SUFFIX = "\n}";

/** Lowers either state-constraint form with spans relative to the authored source. */
export const lowerStateConstraintToHir = (
  code: string,
): LowerTypeScriptResult => {
  const expression = getStateConstraintExpression(code);
  return lowerWrappedBodyToHir(
    expression ?? code,
    "metric",
    expression !== undefined ? `${METRIC_PREFIX}return (\n` : METRIC_PREFIX,
    expression !== undefined ? `\n);${METRIC_SUFFIX}` : METRIC_SUFFIX,
    (lowering) => lowering.lowerMetricModule(),
  );
};

/**
 * Lowers user-authored TypeScript to an `HirFunction`.
 *
 * For dynamics/lambda/kernel surfaces, `code` is either the user-visible
 * `export default Ctor(...)` module or a bare function body ending in
 * `return` (see `user-code-form.ts`). For the `metric` and `scenario-code`
 * surfaces it is always a bare function body ending in `return`; for
 * `scenario-expression` a single expression. All spans in the result are
 * relative to `code`. Returns `ok: false` with a positioned diagnostic when
 * the code is syntactically invalid or falls outside the analyzable subset.
 */
export function lowerTypeScriptToHir(
  code: string,
  surface: HirFunctionSurfaceKind,
  options: LowerTypeScriptOptions = {},
): LowerTypeScriptResult {
  if (
    surface === "dynamics" &&
    options.arity !== undefined &&
    !isSupportedArity(options.arity)
  ) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "hir:dynamics-arity",
          message: `An equation couples between 1 and ${MAX_DIFFERENTIAL_EQUATION_ARITY} tokens; this one is set to ${options.arity}.`,
          severity: "error",
          span: { start: 0, length: 1 },
        },
      ],
    };
  }

  const wrapped = WRAPPED_SURFACES[surface];
  if (wrapped) {
    return lowerWrappedBodyToHir(
      code,
      surface,
      wrapped.prefix,
      wrapped.suffix,
      wrapped.lower,
    );
  }

  const dualFormSurface = surface as DualFormSurfaceKind;
  if (detectUserCodeForm(code) === "body") {
    return lowerWrappedBodyToHir(
      code,
      surface,
      bareBodyPrefix(dualFormSurface, options.arity),
      BARE_BODY_SUFFIX,
      (lowering) => lowering.lowerDualFormBareBody(dualFormSurface),
      options,
    );
  }

  const sourceFile = ts.createSourceFile(
    "user-code.ts",
    code,
    ts.ScriptTarget.ES2020,
    /* setParentNodes */ true,
  );

  // Short-circuit on parse errors so downstream diagnostics don't pile on top
  // of syntactically broken code.
  const parseErrors = parseErrorDiagnostics(sourceFile);
  if (parseErrors) {
    return { ok: false, diagnostics: parseErrors };
  }

  try {
    const fn = new Lowering(sourceFile, surface, options).lowerModule();
    return { ok: true, fn, diagnostics: [] };
  } catch (error) {
    if (error instanceof LowerError) {
      return { ok: false, diagnostics: [error.diagnostic] };
    }
    throw error;
  }
}
