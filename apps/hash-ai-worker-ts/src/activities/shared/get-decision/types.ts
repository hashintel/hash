/** One of the options a choice question picks from. */
type DecisionOption = {
  value: string;
  /** What the option means, for the model. */
  description?: string;
};

/** A question that picks one of its options for the input. */
export type ChoiceQuestion = {
  instructions: string;
  options: DecisionOption[];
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
       * How far the picked option's probability is above an even split, from 0 (no more likely than an even split, or
       * less) to 1 (certain), so that it means the same whatever the number of options or the vendor.
       */
      confidence: number;
    }
  /** The model declined to answer. */
  | { status: "refusal" }
  /** The request or the answer was wrong in a way that repeating it wouldn't fix. */
  | { status: "error"; message: string };

/** What a vendor's adapter returns, before it's checked against the question. */
export type VendorDecision = {
  model: string;
  /** Missing when the vendor rejected the request. */
  usage?: { inputTokens: number; outputTokens: number };
} & (
  | { status: "ok"; choice: string; probabilities: OptionProbability[] }
  | { status: "refusal" }
  | { status: "error"; message: string }
);
