import {
  buildSourcePayload,
  getSourceParts,
  isBuiltSource,
} from "@local/hash-isomorphic-utils/flows/built-sources";

import type {
  ActionStep,
  ActionStepDefinition,
  BuiltSource,
  FallbackSource,
  FallbackValueSource,
  Payload,
  StepInput,
  StepInputPart,
  ValueSource,
} from "@local/hash-isomorphic-utils/flows/types";

/** The two values of an input with a fallback, by the key the step holds each under (see `StepInputPart`). */
export const getFallbackParts = (
  source: FallbackSource,
): { key: "primary" | "fallback"; from: FallbackValueSource }[] => [
  { key: "primary", from: source.primary },
  { key: "fallback", from: source.fallback },
];

/**
 * The parts of a step's inputs that have no value yet, for each input that's built from several values and not built
 * yet.
 */
export const getMissingInputParts = ({
  step,
  stepDefinition,
}: {
  step: ActionStep;
  stepDefinition: ActionStepDefinition;
}) =>
  Object.entries(stepDefinition.inputs).flatMap(([inputName, source]) =>
    isBuiltSource(source) &&
    !step.inputs?.some((input) => input.inputName === inputName)
      ? getSourceParts(source)
          .filter(
            (part) =>
              !step.inputParts?.some(
                (held) =>
                  held.inputName === inputName && held.partKey === part.key,
              ),
          )
          .map((part) => ({ inputName, part }))
      : [],
  );

/** The value a step holds for one of an input's parts, if it has it. */
export const getHeldInputPart = (
  step: ActionStep,
  inputName: string,
  partKey: string,
) =>
  step.inputParts?.find(
    (held) => held.inputName === inputName && held.partKey === partKey,
  )?.payload;

/**
 * Builds a step's input from the parts it holds, leaving out any it doesn't, and drops those parts, leaving
 * `inputParts` empty rather than unset.
 */
const buildInput = (
  step: ActionStep,
  inputName: string,
  source: BuiltSource,
) => {
  const held = (step.inputParts ?? []).filter(
    (part) => part.inputName === inputName,
  );

  /* eslint-disable no-param-reassign -- a run's steps hold its state as it runs */
  step.inputs = [
    ...(step.inputs ?? []),
    {
      inputName,
      payload: buildSourcePayload(
        source,
        (partKey) =>
          held.find((part) => part.partKey === partKey)?.payload.value,
      ),
    },
  ];

  step.inputParts = (step.inputParts ?? []).filter(
    (part) => part.inputName !== inputName,
  );
  /* eslint-enable no-param-reassign */
};

/**
 * Builds every input of a step that's built from several values and isn't built yet, without the parts it has no value
 * for. Called when the step starts, once `getStepReadiness` found that every part it still lacks is optional and its
 * value won't come, such as an attribute from a lookup that didn't find it.
 */
export const buildInputsWithoutMissingParts = ({
  step,
  stepDefinition,
}: {
  step: ActionStep;
  stepDefinition: ActionStepDefinition;
}) => {
  for (const [inputName, source] of Object.entries(stepDefinition.inputs)) {
    if (
      isBuiltSource(source) &&
      !step.inputs?.some((input) => input.inputName === inputName)
    ) {
      buildInput(step, inputName, source);
    }
  }

  if (step.inputParts?.length === 0) {
    // eslint-disable-next-line no-param-reassign -- a run's steps hold its state as it runs
    delete step.inputParts;
  }
};

/**
 * Gives a step the value `getPayload` has for each source of its inputs: an input's own, or one part of an input
 * that's built from several, which is built once it has a value for every part. The step no longer holds the parts of
 * an input it has built. It holds each value of an input with a fallback, which `chooseFallbackInputs` chooses from.
 */
export const addInputValues = ({
  step,
  stepDefinition,
  getPayload,
}: {
  step: ActionStep;
  stepDefinition: ActionStepDefinition;
  /** The payload a source gives now, if it has one to give. */
  getPayload: (source: ValueSource) => Payload | undefined;
}) => {
  const inputs: StepInput[] = [];
  const inputParts: StepInputPart[] = [];

  for (const [inputName, source] of Object.entries(stepDefinition.inputs)) {
    if (isBuiltSource(source) || source.kind === "fallback") {
      const parts = isBuiltSource(source)
        ? getSourceParts(source)
        : getFallbackParts(source);

      for (const part of parts) {
        const payload = getPayload(part.from);

        if (payload) {
          inputParts.push({ inputName, partKey: part.key, payload });
        }
      }

      continue;
    }

    const payload = getPayload(source);

    if (payload) {
      inputs.push({ inputName, payload });
    }
  }

  /* eslint-disable no-param-reassign -- a run's steps hold its state as it runs */
  if (inputs.length > 0) {
    step.inputs = [...(step.inputs ?? []), ...inputs];
  }

  step.inputParts = [...(step.inputParts ?? []), ...inputParts];

  const missing = getMissingInputParts({ step, stepDefinition });

  for (const [inputName, source] of Object.entries(stepDefinition.inputs)) {
    if (
      !isBuiltSource(source) ||
      step.inputs?.some((input) => input.inputName === inputName) ||
      missing.some((missingPart) => missingPart.inputName === inputName)
    ) {
      continue;
    }

    buildInput(step, inputName, source);
  }

  if (step.inputParts.length === 0) {
    delete step.inputParts;
  }
  /* eslint-enable no-param-reassign */
};

/**
 * Gives a step that's ready to run the value of each input with a fallback: its own value if it has it, otherwise its
 * fallback. Only a ready step chooses, as until then its value may still arrive. The step no longer holds either.
 */
export const chooseFallbackInputs = ({
  step,
  stepDefinition,
}: {
  step: ActionStep;
  stepDefinition: ActionStepDefinition;
}) => {
  /* eslint-disable no-param-reassign -- a run's steps hold its state as it runs */
  for (const [inputName, source] of Object.entries(stepDefinition.inputs)) {
    if (
      source.kind !== "fallback" ||
      step.inputs?.some((input) => input.inputName === inputName)
    ) {
      continue;
    }

    const payload =
      getHeldInputPart(step, inputName, "primary") ??
      getHeldInputPart(step, inputName, "fallback");

    if (payload) {
      step.inputs = [...(step.inputs ?? []), { inputName, payload }];
    }

    step.inputParts = step.inputParts?.filter(
      (part) => part.inputName !== inputName,
    );
  }

  if (step.inputParts?.length === 0) {
    delete step.inputParts;
  }
  /* eslint-enable no-param-reassign */
};
