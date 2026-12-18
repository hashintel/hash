export type ChoiceQuestion = {
  instructions: string;
  options: {
    value: string;
    /** What the option means, for the model. */
    description?: string;
  }[];
};

type OptionProbability = { value: string; probability: number };

/** A choice answer: the option picked, how likely each option is, or a reason there's none. */
export type ChoiceAnswer =
  | {
      status: "ok";
      choice: string;
      /** For each option, in the order the question gave them. */
      probabilities: OptionProbability[];
      /**
       * How far the picked option's probability is ahead of the most probable other option, from 0 (no more likely
       * than another) to 1 (certain). Worked out from the probabilities, not taken from the vendor, so that it means
       * the same whatever the vendor.
       */
      confidence: number;
    }
  | { status: "refusal" }
  /** The request or the answer was wrong in a way that repeating it wouldn't fix. */
  | { status: "error"; message: string };

/**
 * A failed call that a vendor's adapter describes in its own words, so its message holds nothing of the request or the
 * API key. Any other error an adapter throws may, and its message isn't logged or passed on.
 */
export class DecisionCallError extends Error {}

/** What a vendor's adapter returns, before it's checked against the question. */
export type VendorDecision = {
  model: string;
  /** Missing when the vendor rejected the request or didn't report token counts. */
  usage?: { inputTokens: number; outputTokens: number };
} & (
  | { status: "ok"; choice: string; probabilities: OptionProbability[] }
  | { status: "refusal" }
  | { status: "error"; message: string }
);
