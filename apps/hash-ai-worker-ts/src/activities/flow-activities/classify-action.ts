import {
  getStorageProvider,
  resolvePayloadValue,
} from "@local/hash-backend-utils/flows/payload-storage";
import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  classifyBothSubjectsMessage,
  classifyEmptyTextMessage,
  classifyEntityProperties,
  validateCategories,
} from "@local/hash-isomorphic-utils/flows/category";
import { maxClassifyEntities } from "@local/hash-isomorphic-utils/flows/limits";
import { getArrayPayloadLength } from "@local/hash-isomorphic-utils/flows/stored-payload-refs";
import { StatusCode } from "@local/status";

import { getDecision } from "../shared/get-decision.js";
import { getFlowContext } from "../shared/get-flow-context.js";
import { loadEntitiesForModel } from "./shared/load-entities-for-model.js";

import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";
import type { Status } from "@local/status";

/**
 * The most characters of input, instructions and categories sent to the model. Kept intentionally portable across
 * decision vendors: OpenAI's Decisions API accepts far more, but Clef-flash reads 24,576 tokens (~73,700 characters at
 * a conservative 3 characters per token for JSON entities) and silently truncates the rest. Capping at 70,000 leaves
 * headroom for prompt framing so steps keep working when the vendor changes.
 */
export const maxClassifyCharacters = 70_000;

const failure = (code: StatusCode, message: string): Status<never> => ({
  code,
  message,
  contents: [],
});

/**
 * Sorts text, or entities by their properties, into one of the categories given, with a decision model. The category
 * output is the name of the one picked, as given but without surrounding spaces; the confidence is how sure the model
 * is, from 0 to 1.
 *
 * Fails without calling the model when given both text and entities or neither, empty text, categories that
 * `validateCategories` rejects, more than `maxClassifyEntities` entities or one that can't be loaded (see
 * `loadEntitiesForModel`), or more than `maxClassifyCharacters` to send. A model that declines, picks something that
 * isn't a category, or rejects the request also fails the step; a call that might succeed if repeated throws, so that
 * Temporal retries the step.
 */
export const classifyAction: FlowActionActivity<"classify"> = async ({
  inputs,
}) => {
  const {
    text,
    entities: entitiesInput,
    entityProperties,
    categories: categoriesInput,
    instructions,
  } = getSimplifiedFlowActionInputs({ inputs, actionType: "classify" });

  if (text !== undefined && entitiesInput !== undefined) {
    return failure(StatusCode.InvalidArgument, classifyBothSubjectsMessage);
  }

  /* The flow's definition connects one of them, so the value it's connected to is missing in this run. */
  if (text === undefined && entitiesInput === undefined) {
    return failure(
      StatusCode.InvalidArgument,
      "There is nothing to classify: no text or entities were given.",
    );
  }

  if (text !== undefined && !text.trim()) {
    return failure(StatusCode.InvalidArgument, classifyEmptyTextMessage);
  }

  /* Counted before resolving, so a stored list that is too long isn't downloaded. */
  const entityCount = entitiesInput ? getArrayPayloadLength(entitiesInput) : 0;

  if (entityCount > maxClassifyEntities) {
    return failure(
      StatusCode.InvalidArgument,
      `At most ${maxClassifyEntities} entities can be classified together, but ${entityCount} were given.`,
    );
  }

  const { userAuthentication, webId, workflowId } = await getFlowContext();

  const storageProvider = getStorageProvider();

  const givenCategories = await resolvePayloadValue(
    { storageProvider, workflowId },
    "Category",
    categoriesInput,
  );

  const categoriesError = validateCategories(givenCategories);

  if (categoriesError) {
    return failure(StatusCode.InvalidArgument, categoriesError);
  }

  /* Trimmed once, so that the model is asked for, and the step outputs, the name a later step compares it with. */
  const categories = givenCategories.map(({ name, description }) => ({
    name: name.trim(),
    description,
  }));

  const questionInstructions = (question: string) =>
    instructions?.trim() ? `${question}\n\n${instructions}` : question;

  const categoryCharacters = categories.reduce(
    (count, { name, description }) =>
      count + name.length + (description?.length ?? 0),
    0,
  );

  const tooLong = (characterCount: string) =>
    failure(
      StatusCode.InvalidArgument,
      `What there is to classify, with the instructions and categories, is too long: ${characterCount} characters, but at most ${maxClassifyCharacters.toLocaleString("en")} fit.`,
    );

  let input: string;
  let question: string;

  if (entitiesInput) {
    /* A stored list of entity IDs, or one item of one (e.g. a for-each item, wrapped into a list), is a reference. */
    const entityIds = [
      ...new Set(
        await resolvePayloadValue(
          { storageProvider, workflowId },
          "EntityId",
          entitiesInput,
        ),
      ),
    ];

    if (entityIds.length === 0) {
      return failure(
        StatusCode.InvalidArgument,
        "There are no entities to classify.",
      );
    }

    const selection = classifyEntityProperties(entityProperties);
    if (selection.error) {
      return failure(StatusCode.InvalidArgument, selection.error);
    }
    const loaded = await loadEntitiesForModel({
      propertyBaseUrls: selection.propertyBaseUrls,
      entityIds,
      webId,
      userAuthentication,
    });

    if ("failure" in loaded) {
      return loaded.failure;
    }

    const single = loaded.entities.length === 1;

    question = single
      ? "Which category does this entity belong in? It's given as the titles of its types and its properties keyed by title."
      : "Which category do these entities belong in, taken together? Each is given as the titles of its types and its properties keyed by title.";

    /*
     * Encoded one at a time and compactly, stopping at the first that goes over, so that entities too large to send
     * aren't all encoded only to be rejected. A list's brackets and commas are counted with them.
     */
    const budget =
      maxClassifyCharacters -
      questionInstructions(question).length -
      categoryCharacters;
    const encoded: string[] = [];
    let characterCount = single ? 0 : 2;

    for (const entity of loaded.entities) {
      const entityJson = JSON.stringify(entity);
      characterCount += entityJson.length + (encoded.length > 0 ? 1 : 0);

      if (characterCount > budget) {
        return tooLong(
          `at least ${(characterCount + maxClassifyCharacters - budget).toLocaleString("en")}`,
        );
      }

      encoded.push(entityJson);
    }

    input = single ? encoded.join("") : `[${encoded.join(",")}]`;
  } else {
    input = text!;
    question = "Which category does this text belong in?";

    const characterCount =
      input.length + questionInstructions(question).length + categoryCharacters;

    if (characterCount > maxClassifyCharacters) {
      return tooLong(characterCount.toLocaleString("en"));
    }
  }

  const answer = await getDecision({
    input,
    question: {
      instructions: questionInstructions(question),
      options: categories.map(({ name, description }) => ({
        value: name,
        description,
      })),
    },
    actorId: userAuthentication.actorId,
  });

  if (answer.status === "refusal") {
    return failure(StatusCode.Internal, "The model declined to classify this.");
  }

  if (answer.status === "error") {
    return failure(StatusCode.Internal, answer.message);
  }

  return {
    code: StatusCode.Ok,
    contents: [
      {
        outputs: [
          {
            outputName: "category",
            payload: { kind: "Text", value: answer.choice },
          },
          {
            outputName: "confidence",
            payload: { kind: "Number", value: answer.confidence },
          },
        ] satisfies FlowActionStepOutput<"classify">[],
      },
    ],
  };
};
