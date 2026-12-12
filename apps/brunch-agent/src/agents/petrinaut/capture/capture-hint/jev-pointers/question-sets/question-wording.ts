import type { NoulQuestion } from "@typesafe-ai/sdk";

/**
 * The words Jev is asked in, and the words the hint shows for what it says.
 * The cutoffs in `jevCutoffs` hold for this wording of the message-level
 * questions and the process cues; a statement or phrase is what the hint
 * shows when Jev says yes.
 */

/** How Jev may use the preceding turn. */
export const precedingTurnReading =
  "Use `previous_user_message` and `assistant_message` only to resolve what `user_message` refers to. A statement made only in `assistant_message` is not the user's evidence.";

/** How Jev reads a question about one span. */
export const spanReading = `Each question that names one of \`spans\` is about that span of \`user_message\`; judge that span, with the rest as context. ${precedingTurnReading}`;

/** What counts as answering an open claim. */
export const claimAnswerFocus = `Answering includes supplying what the claim says is missing or unknown, confirming or rejecting what it proposes, correcting it, or saying it cannot be known. ${precedingTurnReading}`;

/** The levels of the per-span kind Score; Jev never sees their numbers. */
export const kindLevels = [
  "The span does not involve a thing of this kind.",
  "The span implies a thing of this kind without naming it.",
  "The span names a thing of this kind outright.",
] as const;

interface MessageQuestion {
  readonly id: string;
  readonly question: NoulQuestion;
  /** What the hint says when the answer is yes, worded as a pointer. */
  readonly statement: string;
}

export const messageQuestions: readonly MessageQuestion[] = [
  {
    id: "language_not_english",
    question: {
      type: "noul",
      instructions:
        "Is `user_message` written mainly in a language other than English?",
      criteria: {
        true: "Most of the message is in a language other than English",
        false:
          "The message is in English, possibly with foreign names or terms",
      },
    },
    statement: "may be written mainly in a language other than English",
  },
  {
    id: "answers_pending_question",
    question: {
      type: "noul",
      instructions: {
        question:
          "Does `user_message` answer a question asked in `assistant_message`?",
        focus:
          "A partial answer, a correction of the question's premise, or 'I don't know' all count as answering. Changing the subject does not.",
      },
      criteria: {
        true: "The user responds to what the assistant asked",
        false: "There is no pending question, or the user ignores it",
      },
    },
    statement: "may answer a question you asked",
  },
  {
    id: "declines_or_cannot_answer",
    question: {
      type: "noul",
      instructions:
        "Does the user say they do not know, cannot say, or will not answer something the assistant asked?",
      criteria: {
        true: {
          what: "The user leaves a question unanswered on purpose or for lack of knowledge",
          examples: [
            "No idea, we never measured that",
            "Let's skip that for now",
          ],
        },
        false: "The user answers, or no question was pending",
      },
    },
    statement: "may decline, or be unable, to answer something you asked",
  },
  {
    id: "contains_assertion",
    question: {
      type: "noul",
      instructions:
        "Does `user_message` assert at least one fact about how the operation, plan or system is or behaves?",
      criteria: {
        true: {
          what: "The user states something as the case",
          examples: [
            "The dryer takes 25 minutes",
            "Only two forklifts, and receiving uses them too",
          ],
        },
        false: {
          what: "Only questions, acknowledgements, wishes or chat",
          examples: ["ok go on", "what would you suggest?"],
        },
      },
    },
    statement: "may state facts about how the operation is or behaves",
  },
  {
    id: "contains_hypothetical_or_proposal",
    question: {
      type: "noul",
      instructions:
        "Does `user_message` describe something that could be done or might be the case, rather than what is the case?",
      criteria: {
        true: {
          what: "A change under consideration, a possibility, a condition not yet true",
          examples: [
            "We might hire two more nurses",
            "If we bought a second dryer",
          ],
        },
        false: "Everything described is presented as current fact",
      },
    },
    statement:
      "may describe something that could be done or might be the case, not what is",
  },
  {
    id: "contains_wish_or_objective",
    question: {
      type: "noul",
      instructions:
        "Does the user express something they want to achieve, reduce, increase, reach or avoid?",
      criteria: {
        true: {
          what: "A goal, objective, target or thing to avoid",
          examples: [
            "We need waits under 30 minutes",
            "I want to stop paying overtime",
          ],
        },
        false: "No goal or objective is expressed",
      },
    },
    statement: "may say what the person wants to achieve or avoid",
  },
  {
    id: "contains_correction",
    question: {
      type: "noul",
      instructions: {
        question:
          "Does the user correct, retract or contradict something said earlier, by themselves or by the assistant?",
        focus:
          "Include corrections of the assistant's restatement or question premise, not only of recorded facts.",
      },
      criteria: {
        true: {
          what: "The user says an earlier statement or understanding was wrong",
          examples: [
            "No, not the dryer, the oven",
            "Actually it's 40 a day, not 25",
          ],
        },
        false: "Nothing earlier is disputed",
      },
    },
    statement: "may correct or retract something said earlier",
  },
  {
    id: "accepts_assistant_proposal",
    question: {
      type: "noul",
      instructions:
        "Does the user agree to a value, interpretation or wording that the assistant proposed in `assistant_message`?",
      criteria: {
        true: {
          what: "Explicit assent to something the assistant put forward",
          examples: ["Yes, that's right", "Use that estimate"],
        },
        false: "No assent, or the assistant proposed nothing",
      },
    },
    statement: "may agree to something you proposed",
  },
  {
    id: "requests_stop",
    question: {
      type: "noul",
      instructions:
        "Does the user ask to stop, wrap up, or say they are out of time?",
      criteria: {
        true: "An explicit stop, close or out-of-time statement",
        false: "The user continues",
      },
    },
    statement: "may ask to stop or wrap up",
  },
];

interface ProcessCue {
  readonly id: string;
  /** The cue's question as asked of the whole message. */
  readonly question: NoulQuestion & { readonly instructions: string };
  /** The cue as the hint names it. */
  readonly phrase: string;
}

export const processCues: readonly ProcessCue[] = [
  {
    id: "variation_with_condition",
    question: {
      type: "noul",
      instructions:
        "Does the user give a value or behaviour as usual, rough, or dependent on circumstances?",
      criteria: {
        true: {
          what: "Variation, possibly with a selecting condition",
          examples: ["usually about an hour", "it depends on the shift"],
        },
        false: "Values and behaviours are given without qualification",
      },
    },
    phrase: "a value that varies or depends on conditions",
  },
  {
    id: "posted_rule",
    question: {
      type: "noul",
      instructions:
        "Does the user state a rule, policy or invariant in absolute terms such as always, never, or 'the rule is'?",
      criteria: {
        true: {
          what: "A posted rule",
          examples: [
            "Rush orders always jump the queue",
            "We never run the dryer overnight",
          ],
        },
        false: "No absolute rule is stated",
      },
    },
    phrase: "a posted rule",
  },
  {
    id: "waiting",
    question: {
      type: "noul",
      instructions:
        "Does the user describe something having to wait for an input, resource, approval, batch or time?",
      criteria: {
        true: {
          what: "Waiting on something",
          examples: [
            "Then it sits until QC signs it off",
            "We have to wait for a full pallet",
          ],
        },
        false: "No waiting is described",
      },
    },
    phrase: "waiting",
  },
  {
    id: "shared_resource",
    question: {
      type: "noul",
      instructions:
        "Does the user describe a person, machine, bay, vehicle or space that more than one step or group uses?",
      criteria: {
        true: {
          what: "Contention for a shared resource",
          examples: [
            "Receiving and dispatch use the same forklift",
            "The one nurse covers both wards",
          ],
        },
        false: {
          what: "Resources mentioned without sharing",
          examples: ["We have a forklift"],
        },
      },
    },
    phrase: "a shared resource",
  },
  {
    id: "consumed_or_held_input",
    question: {
      type: "noul",
      instructions:
        "Does the user describe a step needing something that is used up, held and released, or consulted?",
      criteria: {
        true: {
          what: "A step's input or requirement",
          examples: [
            "Each batch needs a clean tray",
            "They take the cart with them and bring it back",
          ],
        },
        false: "No step requirement is described",
      },
    },
    phrase: "an input used up or held",
  },
  {
    id: "failure_path",
    question: {
      type: "noul",
      instructions:
        "Does the user describe something breaking, being redone, retried, scrapped, rejected or expiring?",
      criteria: {
        true: {
          what: "A failure or rework path",
          examples: [
            "About one in ten fails inspection and goes back",
            "If it's over two hours we bin it",
          ],
        },
        false: "No failure or rework is described",
      },
    },
    phrase: "a failure or rework path",
  },
  {
    id: "drifting_quantity",
    question: {
      type: "noul",
      instructions:
        "Does the user describe a level, charge, temperature, wear or similar quantity that changes over time until something happens?",
      criteria: {
        true: {
          what: "A drifting quantity with a point at which something changes",
          examples: [
            "The tank drains until the pump kicks in",
            "The oven has to warm up first",
          ],
        },
        false: "No drifting quantity is described",
      },
    },
    phrase: "a drifting quantity",
  },
  {
    id: "mode_change",
    question: {
      type: "noul",
      instructions:
        "Does the user describe a changeover, setup, cleaning or restart between kinds of work?",
      criteria: {
        true: {
          what: "A mode change with its own cost",
          examples: [
            "Switching from blue to white takes a clean-down",
            "Restarting the line takes half an hour",
          ],
        },
        false: "No changeover or setup is described",
      },
    },
    phrase: "a changeover or setup",
  },
  {
    id: "grouped_movement",
    question: {
      type: "noul",
      instructions:
        "Does the user describe things moving or being processed in batches, lots or loads?",
      criteria: {
        true: {
          what: "Grouped movement",
          examples: [
            "We run them in lots of 50",
            "The van goes when it's full",
          ],
        },
        false: "Things move singly or grouping is not mentioned",
      },
    },
    phrase: "batches or loads",
  },
  {
    id: "calendar",
    question: {
      type: "noul",
      instructions:
        "Does the user mention shifts, opening hours, weekends, holidays or other calendar structure?",
      criteria: {
        true: {
          what: "A calendar that separates elapsed time from working time",
          examples: ["Nights have one nurse", "Nothing moves on Sundays"],
        },
        false: "No calendar structure is mentioned",
      },
    },
    phrase: "shifts or calendar",
  },
  {
    id: "reading_or_command",
    question: {
      type: "noul",
      instructions:
        "Does the user describe a reading, display, message or command standing in for a physical state or effect, such as 'the system shows', 'the sensor says' or 'we send the command'?",
      criteria: {
        true: {
          what: "Information or an instruction about the operation that could be stale, lost or late",
          examples: [
            "The level reading goes to the control room",
            "We send a stop command to the pump",
          ],
        },
        false: {
          what: "Physical conditions described directly",
          examples: ["The tank is half full"],
        },
      },
    },
    phrase: "a reading or command standing in for the real state",
  },
];

/** The new-thing question's list of what is worth recording. */
export const worthRecording =
  "a thing, place, step, person or device, rule, happening, measure, goal, bound, setting or particular occurrence";
