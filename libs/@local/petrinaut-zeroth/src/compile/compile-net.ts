import {
  compileScenario,
  type InputArc,
  type OutputArc,
  type Place,
  type Scenario,
  type SDCPN,
  type Transition,
} from "@hashintel/petrinaut-core";
import {
  compileHirArtifacts,
  lowerScenarioToHir,
} from "@hashintel/petrinaut-core/hir";

import { type ZerothFile, type ZerothFileIssue } from "../protocol";
import {
  createPythonNamer,
  pythonAssignment,
  pythonComment,
  pythonString,
} from "./python";
import { readMassActionRate } from "./rate";

/** The names the file's own lines take. */
const reservedNames = [
  "compose",
  "Var",
  "Arc",
  "Place",
  "Transition",
  "Real",
  "net",
];

/** A Zeroth arc kind for each of Petrinaut's input arc types. */
const inputArcKinds: Record<InputArc["type"], string> = {
  standard: "consumption",
  read: "enabling",
  inhibitor: "inhibitor",
};

/** What joins a place and a transition in the name of an arc between them. */
const inputArcJoins: Record<InputArc["type"], string> = {
  standard: "to",
  read: "enables",
  inhibitor: "inhibits",
};

/** The place an arc ends at, or `null` when it ends at a component's port. */
const placeIdOfArc = (arc: InputArc | OutputArc): string | null =>
  arc.placeId ?? (arc.endpoint?.kind === "place" ? arc.endpoint.placeId : null);

const isCount = (value: number): boolean =>
  Number.isInteger(value) && value >= 0;

/** The starting marking and parameter values the file is written with. */
type Setting = {
  /** Names the source of the values in the file's header. */
  source: string;
  tokens: Readonly<Record<string, unknown>>;
  parameterValues: Readonly<Record<string, string>>;
};

/**
 * The marking and parameter values of the net's first scenario, or an empty
 * marking and the parameters' defaults when there is none or it does not
 * compile.
 */
const readSetting = (
  net: SDCPN,
  report: (issue: ZerothFileIssue) => void,
): Setting => {
  const defaults: Setting = {
    source: "every place empty, and the parameters' default values",
    tokens: {},
    parameterValues: Object.fromEntries(
      net.parameters.map((parameter) => [
        parameter.name,
        parameter.defaultValue,
      ]),
    ),
  };
  const scenario: Scenario | undefined = net.scenarios?.[0];
  if (!scenario) {
    return defaults;
  }
  const outcome = compileScenario(
    scenario,
    lowerScenarioToHir(scenario, {
      adHocContext: {
        netParameters: net.parameters,
        places: net.places,
        types: net.types,
      },
    }),
    net.parameters,
    net.places,
    net.types,
  );
  if (!outcome.ok) {
    report({
      subject: `Scenario ${scenario.name}`,
      message: `It does not compile, so the file starts from empty places and the parameters' default values. ${outcome.errors.map((error) => error.message).join(" ")}`,
    });
    return defaults;
  }
  return {
    source: `the scenario ${scenario.name}`,
    tokens: outcome.result.initialState,
    parameterValues: {
      ...defaults.parameterValues,
      ...outcome.result.parameterValues,
    },
  };
};

/** A place the file carries, and the arcs written so far that end at it. */
type FilePlace = {
  place: Place;
  variable: string;
  initial: number;
  /** The variables of the arcs that bring tokens in. */
  inputs: string[];
  /** The variables of the arcs to transitions. */
  outputs: string[];
  /** Whether a rate is scaled by its count, which then has to be a real. */
  scales: boolean;
};

/** The comment that stands in the file where a part of the net is left out. */
const leftOut = ({ subject, message }: ZerothFileIssue): string =>
  pythonComment(`Not written: ${subject}. ${message}`);

/**
 * Writes `net` as a Python program over Zeroth's `reactor.petri`: the places
 * of plain tokens, the four arc kinds with their weights, and the timed
 * transitions whose rate is a constant times token counts. Everything else is
 * left out and listed in `issues`. In the file, a place or a transition that
 * is left out or changed has a comment where it would stand, so every node of
 * the net shows in the file. What concerns the whole file is in its header.
 */
export const compileNetToZeroth = (net: SDCPN): ZerothFile => {
  const issues: ZerothFileIssue[] = [];
  /** The issues about the file as a whole, which its header lists. */
  const headerIssues: ZerothFileIssue[] = [];
  const reportInHeader = (issue: ZerothFileIssue) => {
    issues.push(issue);
    headerIssues.push(issue);
  };
  /** The comments that stand at each place in the file, by the place's id. */
  const placeComments = new Map<string, string[]>();
  const reportAtPlace = (place: Place, message: string, written: boolean) => {
    const issue = { subject: `Place ${place.name}`, message };
    issues.push(issue);
    placeComments.set(place.id, [
      ...(placeComments.get(place.id) ?? []),
      written ? pythonComment(`${issue.subject}. ${message}`) : leftOut(issue),
    ]);
  };
  const nameOf = createPythonNamer(reservedNames);
  const setting = readSetting(net, reportInHeader);

  const parameterLines: string[] = [];
  const parameterNumbers: Record<string, number> = {};
  const parameterVariables: Record<string, string> = {};
  for (const parameter of net.parameters) {
    const value = Number(setting.parameterValues[parameter.name]);
    if (parameter.type !== "boolean" && Number.isFinite(value)) {
      const variable = nameOf(parameter.name);
      parameterNumbers[parameter.name] = value;
      parameterVariables[parameter.name] = variable;
      parameterLines.push(`${variable} = ${value}`);
    }
  }

  const filePlaces = new Map<string, FilePlace>();
  for (const place of net.places) {
    if (place.colorId !== null) {
      reportAtPlace(
        place,
        "It holds coloured tokens, and Zeroth's net library has places of plain tokens only.",
        false,
      );
      continue;
    }
    const tokens = setting.tokens[place.id] ?? 0;
    const starts = typeof tokens === "number" && isCount(tokens);
    if (!starts) {
      reportAtPlace(
        place,
        `It starts with ${JSON.stringify(tokens)}, which is not a whole number of tokens, so the file starts it empty.`,
        true,
      );
    }
    if (typeof place.capacity === "number") {
      reportAtPlace(
        place,
        `Its capacity of ${place.capacity} is not carried over: the place in the file takes any number of tokens.`,
        true,
      );
    }
    filePlaces.set(place.id, {
      place,
      variable: nameOf(place.name),
      initial: starts ? tokens : 0,
      inputs: [],
      outputs: [],
      scales: false,
    });
  }

  const { artifacts, failures } = compileHirArtifacts(net, undefined, {
    includeHir: true,
  });

  const arcLines: string[] = [];
  const transitionLines: string[] = [];
  const transitionVariables: string[] = [];

  /** Why `transition` has no Zeroth form, or `null` after writing it to the file. */
  const writeTransition = (transition: Transition): string | null => {
    if (transition.lambdaType !== "stochastic") {
      return "It fires on a condition, and Zeroth's net library has timed transitions with a rate only.";
    }
    const arcs = [...transition.inputArcs, ...transition.outputArcs];
    if (arcs.length === 0) {
      return "It has no arcs, and a Zeroth transition needs at least one.";
    }
    for (const arc of arcs) {
      const placeId = placeIdOfArc(arc);
      if (placeId === null) {
        return "It is connected to a component's port, and components are not carried over.";
      }
      if (!filePlaces.has(placeId)) {
        const name =
          net.places.find((place) => place.id === placeId)?.name ?? placeId;
        return `It is connected to the place ${name}, which is not in the file.`;
      }
      if (!Number.isInteger(arc.weight) || arc.weight < 1) {
        return `One of its arcs has the weight ${arc.weight}, and a Zeroth arc moves a whole number of tokens, one or more.`;
      }
    }

    const lambda = artifacts.lambdas[transition.id]?.hir;
    if (!lambda) {
      const diagnostics =
        failures
          .find(
            (failure) =>
              failure.itemType === "transition-lambda" &&
              failure.itemId === transition.id,
          )
          ?.diagnostics.map((diagnostic) => diagnostic.message)
          .join(" ") ?? "";
      return `Its rate could not be read. ${diagnostics}`.trim();
    }
    const reading = readMassActionRate(
      lambda,
      parameterNumbers,
      parameterVariables,
    );
    if (!reading.ok) {
      return `Its rate ${reading.reason}.`;
    }
    const inputPlaces = transition.inputArcs.map((arc) =>
      filePlaces.get(placeIdOfArc(arc) ?? ""),
    );
    const scaledBy: FilePlace[] = [];
    for (const placeName of reading.rate.placeNames) {
      const scaled = inputPlaces.find(
        (input) => input?.place.name === placeName,
      );
      if (!scaled) {
        return `Its rate reads the count of ${placeName}, which is not one of its input places.`;
      }
      scaledBy.push(scaled);
    }

    const variable = nameOf(transition.name);
    const inputs = transition.inputArcs.map((arc) => {
      const from = filePlaces.get(placeIdOfArc(arc) ?? "");
      if (!from) {
        throw new Error("Every arc was checked to end at a place of the file.");
      }
      const arcVariable = nameOf(
        `${from.variable}_${inputArcJoins[arc.type]}_${variable}`,
      );
      arcLines.push(
        pythonAssignment(arcVariable, "Arc", [
          pythonString(inputArcKinds[arc.type]),
          ...(arc.weight === 1 ? [] : [String(arc.weight)]),
        ]),
      );
      from.outputs.push(arcVariable);
      return arcVariable;
    });
    const outputs = transition.outputArcs.map((arc) => {
      const to = filePlaces.get(placeIdOfArc(arc) ?? "");
      if (!to) {
        throw new Error("Every arc was checked to end at a place of the file.");
      }
      const arcVariable = nameOf(`${variable}_to_${to.variable}`);
      arcLines.push(
        pythonAssignment(arcVariable, "Arc", [
          pythonString("production"),
          ...(arc.weight === 1 ? [] : [String(arc.weight)]),
        ]),
      );
      to.inputs.push(arcVariable);
      return arcVariable;
    });
    for (const scaled of scaledBy) {
      scaled.scales = true;
    }

    transitionVariables.push(variable);
    transitionLines.push(
      pythonAssignment(variable, "Transition", [
        reading.rate.constantSource,
        ...(inputs.length > 0 ? [`inputs=[${inputs.join(", ")}]`] : []),
        ...(outputs.length > 0 ? [`outputs=[${outputs.join(", ")}]`] : []),
        ...(scaledBy.length > 0
          ? [`scale=[${scaledBy.map((scaled) => scaled.variable).join(", ")}]`]
          : []),
        `name=${pythonString(transition.name)}`,
      ]),
    );
    return null;
  };

  for (const transition of net.transitions) {
    const message = writeTransition(transition);
    if (message !== null) {
      const issue = { subject: `Transition ${transition.name}`, message };
      issues.push(issue);
      transitionLines.push(leftOut(issue));
    }
  }

  const placeLines: string[] = [];
  const placeVariables: string[] = [];
  for (const place of net.places) {
    const filePlace = filePlaces.get(place.id);
    const connected =
      filePlace !== undefined &&
      filePlace.inputs.length + filePlace.outputs.length > 0;
    if (filePlace && !connected) {
      reportAtPlace(
        place,
        "No transition of the file is connected to it, and a Zeroth place needs at least one arc.",
        false,
      );
    }
    placeLines.push(...(placeComments.get(place.id) ?? []));
    if (!filePlace || !connected) {
      continue;
    }
    const { variable, initial, inputs, outputs, scales } = filePlace;
    placeVariables.push(variable);
    placeLines.push(
      pythonAssignment(variable, "Place", [
        String(initial),
        ...(inputs.length > 0 ? [`inputs=[${inputs.join(", ")}]`] : []),
        ...(outputs.length > 0 ? [`outputs=[${outputs.join(", ")}]`] : []),
        ...(scales ? ["count=Var(Real([1, 1]))"] : []),
        `name=${pythonString(place.name)}`,
      ]),
    );
  }

  const componentCount = net.componentInstances?.length ?? 0;
  if (componentCount > 0) {
    reportInHeader({
      subject: "Components",
      message: `The net's ${componentCount} component ${componentCount === 1 ? "instance is" : "instances are"} not carried over.`,
    });
  }

  const scalesAny = [...filePlaces.values()].some((place) => place.scales);
  const marked = issues.length - headerIssues.length;
  const header = [
    "Written by Petrinaut for Zeroth's net library, reactor.petri.",
    `Starts from ${setting.source}.`,
    ...(headerIssues.length === 0
      ? []
      : [
          "",
          "Not in this file:",
          ...headerIssues.map(
            (issue) => `  ${issue.subject}. ${issue.message}`,
          ),
        ]),
    ...(marked === 0
      ? []
      : [
          "",
          `The comments below mark ${marked} ${marked === 1 ? "part" : "parts"} of the net that the file leaves out or changes.`,
        ]),
  ].join("\n");

  const sections =
    transitionVariables.length === 0
      ? [
          pythonComment(header),
          pythonComment(
            "Nothing of the net has a Zeroth form yet: a net needs a timed transition whose rate is a constant times token counts.",
          ),
          ...(placeLines.length > 0 ? [placeLines.join("\n")] : []),
          ...(transitionLines.length > 0 ? [transitionLines.join("\n")] : []),
        ]
      : [
          pythonComment(header),
          [
            "from reactor import Module as compose",
            ...(scalesAny ? ["from reactor import Var"] : []),
            "from reactor.petri import Arc, Place, Transition",
            ...(scalesAny ? ["from reactor.real import Real"] : []),
          ].join("\n"),
          ...(parameterLines.length > 0 ? [parameterLines.join("\n")] : []),
          arcLines.join("\n"),
          placeLines.join("\n"),
          transitionLines.join("\n"),
          `net = compose(${[...transitionVariables, ...placeVariables].join(", ")})`,
        ];

  return { name: "net.py", text: `${sections.join("\n\n")}\n`, issues };
};
