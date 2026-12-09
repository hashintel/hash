import {
  createModels,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";

import { openaiProviderWithAddedModels } from "../../../src/server/openai-provider.ts";
import {
  isChatThinkingLevel,
  LEGACY_PERSONA_THINKING,
  DEFAULT_CHAT_MODEL,
  DEFAULT_CHAT_THINKING,
  STEP_A_MODEL_ID,
} from "../../../src/shared/chat-model.ts";
import { isTurnShape, type TurnShape } from "../../../src/shared/turn-shape.ts";

import type { ThinkingLevel } from "@flue/runtime";

/**
 * Brunch's own model, and the shape of its turns when the run sets one; the
 * persona agent chooses its model through its harness.
 */
export type PersonaRoleSettings = {
  brunchModel: string;
  brunchThinking: ThinkingLevel;
  turnShape?: TurnShape;
};

const resolveTurnShape = (value: string | undefined) => {
  if (value === undefined) return {};
  if (!isTurnShape(value)) throw new Error(`Unsupported turn shape ${value}`);
  return { turnShape: value };
};

const catalog = () => {
  const models = createModels();
  models.setProvider(anthropicProvider());
  models.setProvider(openaiProviderWithAddedModels());
  return models;
};

const parseModelSpecifier = (value: string) => {
  const trimmed = value.trim();
  const index = trimmed.indexOf("/");
  if (index <= 0 || index >= trimmed.length - 1)
    throw new Error("Role model must be a provider/id specifier");
  return { provider: trimmed.slice(0, index), id: trimmed.slice(index + 1) };
};

const resolveRoleSelection = (specifier: string, thinking: string) => {
  const { provider, id } = parseModelSpecifier(specifier);
  const model = catalog().getModel(provider, id);
  if (!model) throw new Error(`Unknown model specifier ${provider}/${id}`);
  if (
    !isChatThinkingLevel(thinking) ||
    !getSupportedThinkingLevels(model).includes(thinking)
  )
    throw new Error(`Unsupported thinking ${thinking} for ${provider}/${id}`);
  return {
    specifier: `${model.provider}/${model.id}`,
    thinking,
  };
};

export const resolvePersonaRoleSettings = (
  input: {
    brunchModel?: string;
    brunchThinking?: string;
    turnShape?: string;
  } = {},
): PersonaRoleSettings => {
  const brunch = resolveRoleSelection(
    input.brunchModel ?? DEFAULT_CHAT_MODEL,
    input.brunchThinking ?? DEFAULT_CHAT_THINKING,
  );
  return {
    brunchModel: brunch.specifier,
    brunchThinking: brunch.thinking,
    ...resolveTurnShape(input.turnShape),
  };
};

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const roleSettingsFromRun = (config: unknown): PersonaRoleSettings => {
  if (!record(config)) throw new Error("Persona run is missing role settings");
  if (
    typeof config.brunchModel === "string" &&
    typeof config.brunchThinking === "string"
  ) {
    if (!isChatThinkingLevel(config.brunchThinking))
      throw new Error("Persona run has an unsupported thinking level");
    return {
      brunchModel: config.brunchModel,
      brunchThinking: config.brunchThinking,
      ...resolveTurnShape(
        typeof config.turnShape === "string" ? config.turnShape : undefined,
      ),
    };
  }
  if (config.model === STEP_A_MODEL_ID) {
    return {
      brunchModel: `anthropic/${STEP_A_MODEL_ID}`,
      brunchThinking: LEGACY_PERSONA_THINKING,
    };
  }
  throw new Error("Persona run is missing role model settings");
};
