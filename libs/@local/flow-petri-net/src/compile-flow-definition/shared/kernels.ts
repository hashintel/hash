import type {
  ArcEndpoint,
  Color,
  ColorElementType,
  Transition,
} from "@hashintel/petrinaut-core";

/**
 * What a transition's kernel needs to know about an arc's place: the id kernels address it by in the compiled net,
 * which for a port of an instance is `<instance id>::<port id>`, and its colour.
 */
export type KernelPlace = { id: string; color: Color };

const defaultValues: Record<ColorElementType, string> = {
  boolean: "false",
  integer: "0",
  real: "0",
  string: '""',
  uuid: '""',
};

const elementDefaults: Record<string, string> = {
  /* A value produced by a step is present unless the executor says otherwise. */
  present: "true",
};

/**
 * Adds a kernel to a transition, producing one token per output arc (every flow-net arc has weight 1).
 *
 * Each output token copies the attributes it shares with the transition's first input token – at least
 * `run_id` and `item_path`, so tokens stay correlated with their run and item – and gives the rest default
 * values. A token for an input port nothing feeds (`isAbsent`) has `present` false. The executor, rather than these kernels, decides the values that matter (references, counts), so the
 * kernels exist to make the net well-formed and simulatable.
 */
export const withKernel = <FlowTransition extends Transition>(
  transition: FlowTransition,
  resolvePlace: (endpoint: ArcEndpoint) => KernelPlace,
  isAbsent: (endpoint: ArcEndpoint) => boolean = () => false,
): FlowTransition => {
  const [firstInputArc] = transition.inputArcs;

  const source = firstInputArc?.endpoint
    ? resolvePlace(firstInputArc.endpoint)
    : null;

  const sourceElementIds = new Set(
    source?.color.elements.map(({ id }) => id) ?? [],
  );

  const tokenFor = ({ color }: KernelPlace, absent: boolean) =>
    `{ ${color.elements
      .map(({ id, type }) => {
        const value =
          absent && id === "present"
            ? "false"
            : sourceElementIds.has(id)
              ? `source.${id}`
              : (elementDefaults[id] ?? defaultValues[type]);

        return `${id}: ${value}`;
      })
      .join(", ")} }`;

  const outputs = transition.outputArcs.flatMap(({ endpoint }) =>
    endpoint
      ? [{ place: resolvePlace(endpoint), absent: isAbsent(endpoint) }]
      : [],
  );

  const lines = [
    ...(source
      ? [`const source = input[${JSON.stringify(source.id)}][0];`]
      : []),
    "return {",
    ...outputs.map(
      ({ place, absent }) =>
        `  ${JSON.stringify(place.id)}: [${tokenFor(place, absent)}],`,
    ),
    "};",
  ];

  return { ...transition, transitionKernelCode: lines.join("\n") };
};
