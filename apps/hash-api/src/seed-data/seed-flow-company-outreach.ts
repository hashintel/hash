/**
 * Seeds a web of a deployed HASH, such as staging, with five company outreach flows and what they need: a Company
 * entity type and its properties, and the companies in `flow-company-outreach/companies.json`. The first four split
 * companies by whether their contact uses a personal email address: the first three with a Filter list on the
 * domains of personal email providers, and the fourth with Classify. The fifth asks a person before sending.
 *
 *  - "First-touch email for picked companies" writes to the companies picked in its run form: one email for up to 20
 *    organisations, from a brief of their details, and one personal note for up to 20 people.
 *  - "Company first-touch email" finds the companies never contacted and counts each side. It writes to the biggest
 *    organisations, as many as its run form asks for, and to the first 20 people. If the brief flags a company of 500
 *    or more staff, its "Escalate" path drafts a note to the account lead.
 *  - "First-touch notes for each person" writes to the first 5 people picked in its run form, each in a For each: an
 *    If gives those never contacted a first note and the others a follow-up. It collects and counts the first notes.
 *  - "Outreach routing" takes the first 5 companies picked in its run form, each in a For each: Classify sorts its
 *    contact as an organisation, a personal address or other, and an If drafts a first-touch email to each
 *    organisation and a personal note to the rest. It collects the category of each company.
 *  - "Outreach approval" takes the first 5 leads picked in its run form, each in a For each: it drafts an email, asks
 *    whoever started the run to approve it with Ask a person, and sends it to the lead's contact only if approved.
 *    Outside production, Send email only sends to @hash.ai addresses, so the seeded companies' contacts fail an
 *    approved send there: approve leads whose contact is your own @hash.ai address.
 *
 * It only uses the GraphQL API, as the signed-in user, so it needs no access to the graph. Sign in to the deployment in
 * a browser, copy the value of its `ory_kratos_session` cookie, and enter it without echoing it or saving it in your
 * shell history. It's kept in an unexported shell variable and passed only to this command, so other programs started
 * from the shell don't inherit it:
 *
 *   read -s HASH_SESSION_COOKIE
 *   HASH_SESSION_COOKIE=$HASH_SESSION_COOKIE HASH_API_URL=https://api.stage.hash.ai yarn workspace @apps/hash-api seed-flow-company-outreach
 *
 * Sign out of the deployment in the browser afterwards, which ends the session the cookie belongs to, and
 * `unset HASH_SESSION_COOKIE`.
 *
 * Options:
 *  - `HASH_API_URL`: the API to seed. Required: there is no default, and production is refused.
 *  - `--dry-run`: print what would be created, and make no requests at all. Needs neither variable.
 *  - `--web-id <uuid>`: an org's web to seed instead of your own. Flows only find entities in the web they run in.
 *  - `--only <names>`: seed only the flows named, separated by commas. The types and companies are seeded either way.
 *  - `--replace-flow <entity-id>`: replace this same-name flow, discarding its edits. Requires `--only` with one name,
 *    and refuses a flow with active schedules.
 *  - `--pause-ms <ms>`: how long to wait after each thing created, 2500 by default and at least 1000.
 *  - `--data <file>`: a JSON file of companies to seed instead of the committed ones, in the same shape.
 *
 * Types and companies (by name) are only created if the web doesn't have them yet. A same-name flow stops the script:
 * a name doesn't establish that this script created it. Replace a reviewed flow by its explicit entity ID, or use
 * `--only` to seed the remaining flows. The script never starts a run or adds a schedule.
 *
 * Why it's slow: on 13 Nov 2026 an earlier seed script made about 100 writes to staging in under a minute, six at a
 * time. The graph starts an embeddings workflow on the AI worker for every entity and type created, the jobs arrived
 * together, and the worker lost its connection to the graph. Whether load caused that or only exposed a network fault
 * was never settled, so this script avoids bursts: it makes one write at a time, waits after each, and stops at the
 * first refused request without retrying.
 */

/* eslint-disable no-console -- A command-line script: its output is for the person running it. */

import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  extractEntityUuidFromEntityId,
  isEntityId,
} from "@blockprotocol/type-system";
import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { isIsoDate } from "@local/hash-isomorphic-utils/flows/datetime";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";
import { maxDraftMessageEntities } from "@local/hash-isomorphic-utils/flows/limits";
import { assertValidFlowDefinition } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";
import {
  currentTimeInstantTemporalAxes,
  fullTransactionTimeAxis,
} from "@local/hash-isomorphic-utils/graph-queries";
import {
  blockProtocolDataTypes,
  blockProtocolPropertyTypes,
  systemDataTypes,
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";
import { slugifyTypeTitle } from "@local/hash-isomorphic-utils/slugify-type-title";

import type { BaseUrl, EntityId } from "@blockprotocol/type-system";
import type { FilterCondition } from "@local/hash-isomorphic-utils/flows/filter-condition";
import type {
  EntityQuery,
  FlowDefinition,
  StepDefinition,
} from "@local/hash-isomorphic-utils/flows/types";

const pickedCompaniesFlowName = "First-touch email for picked companies";
const neverContactedFlowName = "Company first-touch email";
const notesPerPersonFlowName = "First-touch notes for each person";
const outreachRoutingFlowName = "Outreach routing";
const outreachApprovalFlowName = "Outreach approval";
const flowNames = [
  pickedCompaniesFlowName,
  neverContactedFlowName,
  notesPerPersonFlowName,
  outreachRoutingFlowName,
  outreachApprovalFlowName,
];

/** Domains of personal email addresses: a contact at one is a person, not an organisation. Matched with the `@`. */
const personalEmailDomains = [
  "gmail.com",
  "outlook.com",
  "yahoo.com",
  "icloud.com",
];

const defaultPauseMs = 2500;
const minPauseMs = 1000;

/**
 * Whether a host belongs to the production deployment, which this script refuses to write to: `hash.ai` and every
 * subdomain except staging's, so production hosts not listed anywhere here (such as `app-api.hash.ai`) are refused too.
 * A trailing dot names the same host.
 */
const isProductionHost = (hostname: string) => {
  const host = hostname.replace(/\.$/, "");

  const isUnder = (domain: string) =>
    host === domain || host.endsWith(`.${domain}`);

  return isUnder("hash.ai") && !isUnder("stage.hash.ai");
};

const args = process.argv.slice(2);

const getFlagValue = (flag: string) => {
  const index = args.indexOf(flag);

  if (index === -1) {
    return undefined;
  }

  const value = args[index + 1];

  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} needs a value.`);
  }

  return value;
};

const valueFlags = [
  "--web-id",
  "--pause-ms",
  "--data",
  "--only",
  "--replace-flow",
];
const booleanFlags = ["--dry-run"];

type Company = {
  name: string;
  industry: string;
  size: number;
  description: string;
  contactName: string;
  contactEmail: string;
  lastContacted?: string;
};

const textFields = [
  "name",
  "industry",
  "description",
  "contactName",
  "contactEmail",
] as const;

/** Reads and checks a companies file, so a mistake in a private list stops the script before it writes anything. */
const readCompanies = (file: string): Company[] => {
  const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`${file} must hold a non-empty array of companies.`);
  }

  const names = new Set<string>();

  return parsed.map((entry: unknown, index): Company => {
    const where = `Company ${index + 1} in ${file}`;

    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`${where} must be an object.`);
    }

    const record = entry as Record<string, unknown>;

    for (const field of textFields) {
      const value = record[field];

      if (typeof value !== "string" || value.trim() === "") {
        throw new Error(`${where} needs a "${field}" text.`);
      }
    }

    if (
      typeof record.size !== "number" ||
      !Number.isInteger(record.size) ||
      record.size < 0
    ) {
      throw new Error(`${where} needs a "size": a whole number, 0 or more.`);
    }

    if (
      record.lastContacted !== undefined &&
      (typeof record.lastContacted !== "string" ||
        !isIsoDate(record.lastContacted))
    ) {
      throw new Error(
        `${where} has a "lastContacted" that isn't a date (YYYY-MM-DD).`,
      );
    }

    const company = record as Company;

    if (names.has(company.name)) {
      throw new Error(`${where} has the same name as another: ${company.name}`);
    }

    names.add(company.name);

    return company;
  });
};

const dataTypeIds = {
  text: blockProtocolDataTypes.text.dataTypeId,
  number: blockProtocolDataTypes.number.dataTypeId,
  date: systemDataTypes.date.dataTypeId,
  email: systemDataTypes.email.dataTypeId,
} as const;

/**
 * The Company type's own properties. Contact Email has the Email data type: Filter list's conditions offer a property
 * of it as text, as they do any string data type that isn't a date.
 */
const propertyTypeDefinitions = {
  industry: {
    title: "Industry",
    description: "The industry a company works in.",
    dataTypeId: dataTypeIds.text,
  },
  size: {
    title: "Size",
    description: "How many people a company employs.",
    dataTypeId: dataTypeIds.number,
  },
  contactName: {
    title: "Contact Name",
    description: "The person to write to at a company.",
    dataTypeId: dataTypeIds.text,
  },
  contactEmail: {
    title: "Contact Email",
    description: "The email address of the person to write to at a company.",
    dataTypeId: dataTypeIds.email,
  },
  lastContacted: {
    title: "Last Contacted",
    description: "When we last wrote to a company. Empty if we never have.",
    dataTypeId: dataTypeIds.date,
  },
} as const;

type PropertyKey = keyof typeof propertyTypeDefinitions;

const companyTypeTitle = "Company";

const nameBaseUrl = blockProtocolPropertyTypes.name.propertyTypeBaseUrl;
const descriptionBaseUrl =
  blockProtocolPropertyTypes.description.propertyTypeBaseUrl;

/** The types and properties the flows read, by base URL. */
type FlowTypeUrls = {
  company: BaseUrl;
  contactEmail: BaseUrl;
  lastContacted: BaseUrl;
  size: BaseUrl;
};

type RunAfter = NonNullable<StepDefinition<string>["runAfter"]>;

/**
 * Sets the steps each step runs after, which the editor draws as the lines between them, and the names of their paths,
 * including steps inside a For each: `defineFlow` only sets the outputs a step reads. Then validates the definition, so
 * a mistake stops the script before it writes anything.
 */
const connectSteps = (
  flowDefinition: FlowDefinition,
  runAfter: Record<string, RunAfter>,
  pathNames: Record<string, Record<string, string>> = {},
): FlowDefinition => {
  const connect = (steps: StepDefinition<string>[]): StepDefinition<string>[] =>
    steps.map((flowStep) => {
      const connected = runAfter[flowStep.stepId]
        ? { ...flowStep, runAfter: runAfter[flowStep.stepId] }
        : flowStep;

      if (connected.kind === "for-each") {
        return { ...connected, steps: connect(connected.steps) };
      }

      return pathNames[connected.stepId]
        ? { ...connected, pathNames: pathNames[connected.stepId] }
        : connected;
    });

  return assertValidFlowDefinition({
    ...flowDefinition,
    steps: connect(flowDefinition.steps),
  });
};

/** Whether a company's contact uses a personal email address, as the condition rows save it. */
const isPersonalEmail = (urls: FlowTypeUrls): FilterCondition => ({
  kind: "any",
  conditions: personalEmailDomains.map((domain) => ({
    kind: "condition",
    subject: {
      kind: "entityProperty",
      propertyTypeBaseUrl: urls.contactEmail,
      payloadKind: "Text",
    },
    operator: "endsWith",
    value: { kind: "Text", value: `@${domain}` },
  })),
});

const splitDescription = "Organisation or person?";

const briefInstructions =
  "Write a short brief for someone about to write a first-touch email to each company given. For each one, say who the contact is, what the company does, its industry and size, and when we last contacted it, or that we never have. Use a few bullet points per company. This is notes for the writer, not the email itself.";

const emailInstructions =
  "Write a friendly first-touch email from HASH to the contact at the company in the brief, under 150 words. Mention what the company does, and suggest a short call. If the brief covers more than one company, write one email that suits each of them, with [Company] and [First name] placeholders.";

/**
 * The most items a flow's For each takes, such as the people "First-touch notes for each person" drafts a note to.
 * A For each starts every item at once, and one failed item fails the whole run, so it's kept low.
 */
const maxForEachItems = 5;

const notePerPersonInstructions =
  "Write a short, warm note from HASH to the person given, under 100 words. They use a personal email address, so write to them as an individual, not as a company, and avoid corporate language.";

const followUpInstructions =
  "Write a short follow-up note from HASH to the person given, under 80 words. We've written to them before, so don't introduce HASH again: check in, and ask whether now is a good time to talk. They use a personal email address, so write to them as an individual, not as a company.";

const personalNoteInstructions = `${notePerPersonInstructions} If several people are given, write one note with a [First name] placeholder.`;

/** Drafts emails to the companies picked in the run form. */
const buildPickedCompaniesFlow = (urls: FlowTypeUrls): FlowDefinition => {
  const { flowDefinition } = defineFlow(
    {
      flowDefinitionId: crypto.randomUUID(),
      name: pickedCompaniesFlowName,
      description:
        "Split the companies picked by whether their contact is a person or an organisation, and draft a first-touch email to each",
      inputs: {
        companies: flowInput("EntityId", {
          array: true,
          label: "Companies",
          description: "The companies to write to",
        }),
      },
    },
    ({ inputs, step }) => {
      const split = step("splitContacts", actions.filterList, {
        description: splitDescription,
        inputs: {
          items: inputs.companies,
          condition: constant("FilterCondition", isPersonalEmail(urls)),
        },
      });

      const firstOrganisations = step(
        "keepFirstOrganisations",
        actions.takeFirst,
        {
          description: `Keep the first ${maxDraftMessageEntities} organisations`,
          inputs: {
            items: split.outputs.nonMatching,
            count: constant("Number", maxDraftMessageEntities),
          },
        },
      );

      const details = step("pickDetails", actions.draftMessage, {
        description: "Pick out the details",
        inputs: {
          instructions: constant("Text", briefInstructions),
          entities: firstOrganisations.outputs.items,
        },
      });

      const email = step("writeEmail", actions.draftMessage, {
        description: "Write the email",
        inputs: {
          instructions: constant("Text", emailInstructions),
          context: details.outputs.body,
        },
      });

      const firstPeople = step("keepFirstPeople", actions.takeFirst, {
        description: `Keep the first ${maxDraftMessageEntities} people`,
        inputs: {
          items: split.outputs.matching,
          count: constant("Number", maxDraftMessageEntities),
        },
      });

      const note = step("personalNote", actions.draftMessage, {
        description: "Personal note",
        inputs: {
          instructions: constant("Text", personalNoteInstructions),
          entities: firstPeople.outputs.items,
        },
      });

      return {
        outputs: {
          "Email subject": email.outputs.subject,
          "Email body": email.outputs.body,
          "Personal note subject": note.outputs.subject,
          "Personal note body": note.outputs.body,
        },
      };
    },
  );

  return connectSteps(flowDefinition, {
    keepFirstOrganisations: [{ stepId: "splitContacts" }],
    pickDetails: [{ stepId: "keepFirstOrganisations" }],
    writeEmail: [{ stepId: "pickDetails" }],
    keepFirstPeople: [{ stepId: "splitContacts" }],
    personalNote: [{ stepId: "keepFirstPeople" }],
  });
};

/**
 * Finds the companies never contacted and drafts emails to the biggest organisations among them, flagging a large one
 * for the account lead, and a note to the people.
 */
const buildNeverContactedFlow = (urls: FlowTypeUrls): FlowDefinition => {
  /* In the shape Find entities' query builder writes: `{ all: [types, conditions] }`. */
  const neverContacted: EntityQuery = {
    filter: {
      all: [
        {
          any: [
            {
              equal: [
                { path: ["type", "baseUrl"] },
                { parameter: urls.company },
              ],
            },
          ],
        },
        {
          all: [
            {
              not: {
                exists: { path: ["properties", urls.lastContacted] },
              },
            },
          ],
        },
      ],
    },
  };

  const startsWithLarge: FilterCondition = {
    kind: "all",
    conditions: [
      {
        kind: "condition",
        subject: { kind: "input", payloadKind: "Text" },
        operator: "startsWith",
        value: { kind: "Text", value: "LARGE" },
      },
    ],
  };

  const { flowDefinition } = defineFlow(
    {
      flowDefinitionId: crypto.randomUUID(),
      name: neverContactedFlowName,
      description:
        "Find the companies we've never contacted, and draft a first-touch email to the biggest organisations and a note to the people",
      inputs: {
        howMany: flowInput("Number", {
          label: "How many organisations?",
          description: "How many of the biggest organisations to write to",
        }),
      },
    },
    ({ inputs, step }) => {
      const found = step("findNeverContacted", actions.queryEntities, {
        description: "Companies never contacted",
        inputs: { query: constant("EntityQuery", neverContacted) },
      });

      const split = step("splitContacts", actions.filterList, {
        description: splitDescription,
        inputs: {
          items: found.outputs.entities,
          condition: constant("FilterCondition", isPersonalEmail(urls)),
        },
      });

      const organisationCount = step("countOrganisations", actions.aggregate, {
        description: "Count organisations",
        inputs: {
          items: split.outputs.nonMatching,
          aggregation: constant("Aggregation", { operation: "count" }),
        },
      });

      const peopleCount = step("countPeople", actions.aggregate, {
        description: "Count people",
        inputs: {
          items: split.outputs.matching,
          aggregation: constant("Aggregation", { operation: "count" }),
        },
      });

      const biggestFirst = step("biggestFirst", actions.orderBy, {
        description: "Biggest first",
        inputs: {
          items: split.outputs.nonMatching,
          sortBy: constant("SortKey", {
            subject: {
              kind: "entityProperty",
              propertyTypeBaseUrl: urls.size,
              payloadKind: "Number",
            },
            direction: "descending",
          }),
        },
      });

      const biggest = step("keepBiggest", actions.takeFirst, {
        description: "Keep the biggest",
        inputs: { items: biggestFirst.outputs.items, count: inputs.howMany },
      });

      /* Draft email takes at most 20 entities, and the run form's count can be more. */
      const atMost = step("keepAtMostOrganisations", actions.takeFirst, {
        description: `Keep at most ${maxDraftMessageEntities}`,
        inputs: {
          items: biggest.outputs.items,
          count: constant("Number", maxDraftMessageEntities),
        },
      });

      const details = step("pickDetails", actions.draftMessage, {
        description: "Pick out the details",
        inputs: {
          instructions: constant(
            "Text",
            `${briefInstructions} If any company given has 500 or more staff, start the subject with "LARGE:"; otherwise, don't.`,
          ),
          entities: atMost.outputs.items,
        },
      });

      step("writeEmail", actions.draftMessage, {
        description: "Write the email",
        inputs: {
          instructions: constant("Text", emailInstructions),
          context: details.outputs.body,
        },
      });

      step("anyLarge", actions.if, {
        description: "Any large company?",
        inputs: {
          value: details.outputs.subject,
          condition: constant("FilterCondition", startsWithLarge),
        },
      });

      step("noteToLead", actions.draftMessage, {
        description: "Note to the account lead",
        inputs: {
          instructions: constant(
            "Text",
            "Write a short note to our account lead about the large companies in the brief: who they are, why they're worth a careful first touch, and a request to review the first-touch email before it goes out. Under 120 words.",
          ),
          context: details.outputs.body,
        },
      });

      const firstPeople = step("keepFirstPeople", actions.takeFirst, {
        description: `Keep the first ${maxDraftMessageEntities} people`,
        inputs: {
          items: split.outputs.matching,
          count: constant("Number", maxDraftMessageEntities),
        },
      });

      step("personalNote", actions.draftMessage, {
        description: "Personal note",
        inputs: {
          instructions: constant("Text", personalNoteInstructions),
          entities: firstPeople.outputs.items,
        },
      });

      return {
        outputs: {
          "Organisations never contacted": organisationCount.outputs.result,
          "People never contacted": peopleCount.outputs.result,
        },
      };
    },
  );

  return connectSteps(
    flowDefinition,
    {
      splitContacts: [{ stepId: "findNeverContacted" }],
      countOrganisations: [{ stepId: "splitContacts" }],
      countPeople: [{ stepId: "splitContacts" }],
      biggestFirst: [{ stepId: "splitContacts" }],
      keepBiggest: [{ stepId: "biggestFirst" }],
      keepAtMostOrganisations: [{ stepId: "keepBiggest" }],
      pickDetails: [{ stepId: "keepAtMostOrganisations" }],
      writeEmail: [{ stepId: "pickDetails" }],
      anyLarge: [{ stepId: "writeEmail" }],
      /* Only on If's Yes path, as the editor connects a step to a path. */
      noteToLead: [{ stepId: "anyLarge", outputName: "true" }],
      keepFirstPeople: [{ stepId: "splitContacts" }],
      personalNote: [{ stepId: "keepFirstPeople" }],
    },
    { anyLarge: { true: "Escalate" } },
  );
};

/**
 * Drafts a note of their own to each of the first people picked in the run form: a first note to those never contacted,
 * and a follow-up to the others. Only the first notes are collected and counted.
 */
const buildNotesPerPersonFlow = (urls: FlowTypeUrls): FlowDefinition => {
  const isNeverContacted: FilterCondition = {
    kind: "all",
    conditions: [
      {
        kind: "condition",
        subject: {
          kind: "entityProperty",
          propertyTypeBaseUrl: urls.lastContacted,
          payloadKind: "Date",
        },
        operator: "isEmpty",
      },
    ],
  };

  const { flowDefinition } = defineFlow(
    {
      flowDefinitionId: crypto.randomUUID(),
      name: notesPerPersonFlowName,
      description:
        "Draft a note to each person picked whose contact uses a personal email address: a first note to those never contacted, and a follow-up to the others",
      inputs: {
        companies: flowInput("EntityId", {
          array: true,
          label: "Companies",
          description: "The companies to write to",
        }),
      },
    },
    ({ inputs, step, forEach }) => {
      const split = step("splitContacts", actions.filterList, {
        description: splitDescription,
        inputs: {
          items: inputs.companies,
          condition: constant("FilterCondition", isPersonalEmail(urls)),
        },
      });

      const firstPeople = step("keepFirstPeople", actions.takeFirst, {
        description: `Keep the first ${maxForEachItems} people`,
        inputs: {
          items: split.outputs.matching,
          count: constant("Number", maxForEachItems),
        },
      });

      // Named as the editor names a collected output, after the output it collects.
      const firstNotes = forEach("forEachPerson", firstPeople.outputs.items, {
        description: "For each person",
        collectAs: "collectedBody",
        steps: (person, scope) => {
          scope.step("neverContacted", actions.if, {
            description: "Never contacted?",
            inputs: {
              value: person,
              condition: constant("FilterCondition", isNeverContacted),
            },
          });

          const firstNote = scope.step("firstNote", actions.draftMessage, {
            description: "First note",
            inputs: {
              instructions: constant("Text", notePerPersonInstructions),
              entities: person.wrap(),
            },
          });

          scope.step("followUp", actions.draftMessage, {
            description: "Follow-up",
            inputs: {
              instructions: constant("Text", followUpInstructions),
              entities: person.wrap(),
            },
          });

          return firstNote.outputs.body;
        },
      });

      const count = step("countFirstNotes", actions.aggregate, {
        description: "Count first notes",
        inputs: {
          items: firstNotes,
          aggregation: constant("Aggregation", { operation: "count" }),
        },
      });

      return {
        outputs: {
          "First notes": firstNotes,
          "First notes drafted": count.outputs.result,
        },
      };
    },
  );

  return connectSteps(
    flowDefinition,
    {
      keepFirstPeople: [{ stepId: "splitContacts" }],
      forEachPerson: [{ stepId: "keepFirstPeople" }],
      /* On the If's paths, as the editor connects a step to a path. */
      firstNote: [{ stepId: "neverContacted", outputName: "true" }],
      followUp: [{ stepId: "neverContacted", outputName: "false" }],
      countFirstNotes: [{ stepId: "forEachPerson" }],
    },
    { neverContacted: { true: "First note", false: "Follow-up" } },
  );
};

/** Names only, as the editor's Categories field shows them: what each means is in the instructions. */
const contactCategories = [
  { name: "Organisation" },
  { name: "Personal" },
  { name: "Other" },
];

const classifyContactInstructions =
  "Decide from the contact's email address alone, not from the company's name, description or size. Organisation: an address at the domain of a company, university or other organisation, including the company's own domain, even a made-up one such as one ending in .example. Personal: an address at a free email provider, such as Gmail, Outlook, Yahoo or iCloud. Other: anything that is neither, such as a missing or malformed address.";

const organisationEmailInstructions =
  "Write a friendly first-touch email from HASH to the contact at the company given, under 150 words. Greet them by name, mention what the company does, and suggest a short call.";

/**
 * Drafts an email of its own to each of the first companies picked in the run form, after Classify sorts its contact:
 * a first-touch email to an organisation, and a personal note to a personal address or anything else.
 */
const buildOutreachRoutingFlow = (urls: FlowTypeUrls): FlowDefinition => {
  const isOrganisation: FilterCondition = {
    kind: "all",
    conditions: [
      {
        kind: "condition",
        subject: { kind: "input", payloadKind: "Text" },
        operator: "equals",
        value: { kind: "Text", value: "Organisation" },
      },
    ],
  };

  const { flowDefinition } = defineFlow(
    {
      flowDefinitionId: crypto.randomUUID(),
      name: outreachRoutingFlowName,
      description:
        "Sort the contact of each company picked with AI, and draft a first-touch email to each organisation and a personal note to the others",
      inputs: {
        companies: flowInput("EntityId", {
          array: true,
          label: "Companies (contact emails sent to OpenAI)",
          description: `The companies to write to: the first ${maxForEachItems} are used. Classify sends each contact email to OpenAI, and each draft sends the company's details to Anthropic`,
        }),
      },
    },
    ({ inputs, step, forEach }) => {
      const firstCompanies = step("keepFirstCompanies", actions.takeFirst, {
        description: `Keep the first ${maxForEachItems} companies`,
        inputs: {
          items: inputs.companies,
          count: constant("Number", maxForEachItems),
        },
      });

      // Named as the editor names a collected output, after the output it collects.
      const categories = forEach(
        "forEachCompany",
        firstCompanies.outputs.items,
        {
          description: "For each company",
          collectAs: "collectedCategory",
          steps: (company, scope) => {
            const classified = scope.step("classifyContact", actions.classify, {
              description: "Sort each email address",
              inputs: {
                entities: company.wrap(),
                entityProperties: constant("Text", urls.contactEmail),
                categories: constant("Category", contactCategories),
                instructions: constant("Text", classifyContactInstructions),
              },
            });

            scope.step("isOrganisation", actions.if, {
              description: "Category is Organisation?",
              inputs: {
                value: classified.outputs.category,
                condition: constant("FilterCondition", isOrganisation),
              },
            });

            scope.step("outreachEmail", actions.draftMessage, {
              description: "Write the outreach email",
              inputs: {
                instructions: constant("Text", organisationEmailInstructions),
                entities: company.wrap(),
              },
            });

            scope.step("personalNote", actions.draftMessage, {
              description: "Personal note",
              inputs: {
                instructions: constant("Text", notePerPersonInstructions),
                entities: company.wrap(),
              },
            });

            return classified.outputs.category;
          },
        },
      );

      return { outputs: { Categories: categories } };
    },
  );

  return connectSteps(
    flowDefinition,
    {
      forEachCompany: [{ stepId: "keepFirstCompanies" }],
      isOrganisation: [{ stepId: "classifyContact" }],
      /* On the If's paths, as the editor connects a step to a path. */
      outreachEmail: [{ stepId: "isOrganisation", outputName: "true" }],
      personalNote: [{ stepId: "isOrganisation", outputName: "false" }],
    },
    /* Only Yes can be renamed: the editor always calls the No path "No". */
    { isOrganisation: { true: "Organisation" } },
  );
};

/**
 * The subject of every email "Outreach approval" sends. It's fixed, rather than the draft's own, because Ask a person
 * shows one text below its question, which is the body: the question names the subject, so the person approves the
 * whole email that is sent.
 */
const approvalEmailSubject = "A short call with HASH?";

const approvalEmailInstructions =
  "Write the body of a friendly first-touch email from HASH to the contact at the company given, under 150 words. Greet them by name, mention what the company does, and suggest a short call. End with a sign-off from the HASH team. Write only the body: the subject is set separately.";

/**
 * Drafts an email to each of the first leads picked in the run form, asks the person who started the run whether to
 * send it, and sends it to the lead's contact only if they approve. Rejected ends that lead.
 */
const buildOutreachApprovalFlow = (urls: FlowTypeUrls): FlowDefinition => {
  const { flowDefinition } = defineFlow(
    {
      flowDefinitionId: crypto.randomUUID(),
      name: outreachApprovalFlowName,
      description:
        "Draft a first-touch email to each lead picked, ask whoever started the run to approve it, and send it to the lead's contact only if they do",
      inputs: {
        companies: flowInput("EntityId", {
          array: true,
          label: "Leads",
          description: `The companies to write to: the first ${maxForEachItems} are used. Each draft sends the company's details to Anthropic`,
        }),
      },
    },
    ({ inputs, step, forEach }) => {
      const firstLeads = step("keepFirstLeads", actions.takeFirst, {
        description: `Keep the first ${maxForEachItems} leads`,
        inputs: {
          items: inputs.companies,
          count: constant("Number", maxForEachItems),
        },
      });

      // Named as the editor names a collected output, after the output it collects.
      const reviewers = forEach("forEachLead", firstLeads.outputs.items, {
        description: "For each lead",
        collectAs: "collectedReviewer",
        steps: (lead, scope) => {
          const draft = scope.step("draftEmail", actions.draftMessage, {
            description: "Draft the email",
            inputs: {
              instructions: constant("Text", approvalEmailInstructions),
              entities: lead.wrap(),
            },
          });

          const contactEmail = scope.step(
            "readContactEmail",
            actions.readEntity,
            {
              description: "Read the contact's email address",
              inputs: {
                entityId: lead,
                property: constant("EntityProperty", {
                  kind: "entityProperty",
                  propertyTypeBaseUrl: urls.contactEmail,
                }),
              },
              typeArguments: { T: "Text" },
            },
          );

          /* No assignees, so it asks the user the run acts for: whoever started it. */
          const approval = scope.step("askToSend", actions.askAPerson, {
            description: "Send this email?",
            inputs: {
              question: constant(
                "Text",
                `Send this email to the lead's contact, with the subject "${approvalEmailSubject}"?`,
              ),
              context: draft.outputs.body,
              entities: lead.wrap(),
            },
          });

          scope.step("sendEmail", actions.sendEmail, {
            description: "Send the email",
            inputs: {
              /* A lead without a contact email skips the send. */
              to: contactEmail.outputs.value.orSkip(),
              subject: constant("Text", approvalEmailSubject),
              body: draft.outputs.body,
            },
          });

          return approval.outputs.reviewer;
        },
      });

      return { outputs: { "Answered by": reviewers } };
    },
  );

  return connectSteps(flowDefinition, {
    forEachLead: [{ stepId: "keepFirstLeads" }],
    readContactEmail: [{ stepId: "draftEmail" }],
    askToSend: [{ stepId: "readContactEmail" }],
    /* Only on the Approved path: Rejected has no step, so it ends that lead. */
    sendEmail: [{ stepId: "askToSend", outputName: "approved" }],
  });
};

/** The flows named, in the order they're seeded. */
const buildFlows = (urls: FlowTypeUrls, names: string[]) =>
  [
    buildPickedCompaniesFlow(urls),
    buildNeverContactedFlow(urls),
    buildNotesPerPersonFlow(urls),
    buildOutreachRoutingFlow(urls),
    buildOutreachApprovalFlow(urls),
  ].filter(({ name }) => names.includes(name));

const describeCompany = (company: Company) =>
  `${company.name} (${company.industry}, size ${company.size}, ${company.contactName} <${company.contactEmail}>, ${
    company.lastContacted
      ? `last contacted ${company.lastContacted}`
      : "never contacted"
  })`;

const printDryRun = (
  companies: Company[],
  pauseMs: number,
  names: string[],
) => {
  const placeholder = (kind: string, title: string) =>
    `https://hash.example/@you/types/${kind}/${title}/` as BaseUrl;
  const flows = buildFlows(
    {
      company: placeholder("entity-type", "company"),
      contactEmail: placeholder("property-type", "contact-email"),
      lastContacted: placeholder("property-type", "last-contacted"),
      size: placeholder("property-type", "size"),
    },
    names,
  );
  const writes =
    Object.keys(propertyTypeDefinitions).length +
    1 +
    companies.length +
    flows.length;

  console.log(
    "Dry run: no requests are made. In a web that has none of these yet, the script would create:",
  );
  console.log(
    `\n${Object.keys(propertyTypeDefinitions).length} property types, each only if the web has none of its title:`,
  );
  for (const { title, dataTypeId } of Object.values(propertyTypeDefinitions)) {
    console.log(`  - ${title} (${dataTypeId})`);
  }
  console.log(
    `\n1 entity type, "${companyTypeTitle}", with the built-in Name and Description and the properties above.`,
  );
  console.log(
    `\n${companies.length} companies, each only if the web has no company of its name:`,
  );
  for (const company of companies) {
    console.log(`  - ${describeCompany(company)}`);
  }
  for (const flow of flows) {
    console.log(
      `\nFlow "${flow.name}", stopping on a name collision unless --replace-flow selects its entity ID:`,
    );
    console.log(
      `  - Input: ${flow.inputs.map(({ label, name }) => label ?? name).join(", ")}`,
    );
    /* Steps inside a For each are indented under it. */
    const printSteps = (steps: StepDefinition<string>[], indent: string) => {
      for (const flowStep of steps) {
        const after = (flowStep.runAfter ?? []).map(({ stepId, outputName }) =>
          outputName ? `${stepId} (${outputName})` : stepId,
        );

        console.log(
          `${indent}- ${flowStep.stepId}: ${flowStep.description}${after.length > 0 ? `, after ${after.join(", ")}` : ""}`,
        );
        if (flowStep.kind === "for-each") {
          printSteps(flowStep.steps, `${indent}  `);
        }
      }
    };

    printSteps(flow.steps, "  ");
    console.log(
      `  - Outputs: ${flow.outputs.map(({ name, stepId, outputName }) => `${name} (${stepId}.${outputName})`).join(", ")}`,
    );
  }
  console.log(
    `\nThe flow definitions passed local validation. That's at most ${writes} writes, one at a time, with a ${pauseMs} ms pause after each: about ${Math.ceil(
      (writes * pauseMs) / 1000,
    )} seconds of pauses.`,
  );
};

/** The API's URL, if it may be seeded: not production, and over HTTPS unless it's this machine. */
const getApiUrl = () => {
  const value = process.env.HASH_API_URL;

  if (!value) {
    throw new Error(
      "Set HASH_API_URL to the API to seed, e.g. https://api.stage.hash.ai. There is no default.",
    );
  }

  const url = new URL(value);
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

  if (isProductionHost(url.hostname)) {
    throw new Error(
      `${url.hostname} is production, which this script doesn't seed.`,
    );
  }

  if (url.protocol !== "https:" && !isLoopback) {
    throw new Error(
      `HASH_API_URL must use HTTPS for a host other than this machine, so the session cookie isn't sent in the clear.`,
    );
  }

  return url.origin;
};

type OntologyType = {
  schema: { $id: string; title: string; oneOf?: { $ref?: string }[] };
  metadata: { recordId: { baseUrl: BaseUrl } };
};

type SerializedEntity = {
  properties: Record<string, unknown>;
  metadata: { recordId: { entityId: string; editionId: string } };
};

type FlowSaveResult = {
  flowDefinitionEntityId: string;
  isRunnable: boolean;
  diagnostics: { severity: string; message: string }[];
};

const seed = async ({
  companies,
  pauseMs,
  webIdFlag,
  replaceFlowId,
  names,
}: {
  companies: Company[];
  pauseMs: number;
  webIdFlag: string | undefined;
  replaceFlowId: string | undefined;
  names: string[];
}) => {
  const apiUrl = getApiUrl();
  const sessionCookie = process.env.HASH_SESSION_COOKIE;

  if (!sessionCookie) {
    throw new Error(
      "Set HASH_SESSION_COOKIE to the value of the deployment's ory_kratos_session cookie: read -s HASH_SESSION_COOKIE, then run the script with HASH_SESSION_COOKIE=$HASH_SESSION_COOKIE before it.",
    );
  }

  /** Makes one request, and throws if the API refuses it. Never retries. */
  const graphql = async <T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> => {
    const response = await fetch(`${apiUrl}/graphql`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `ory_kratos_session=${sessionCookie}`,
      },
      body: JSON.stringify({ query, variables }),
    });

    const body = (await response.json().catch(() => undefined)) as
      | { data?: T; errors?: { message: string }[] }
      | undefined;

    if (!body?.data || body.errors?.length) {
      throw new Error(
        `The API refused a request (HTTP ${response.status}): ${
          body?.errors?.map(({ message }) => message).join("; ") ??
          response.statusText
        }`,
      );
    }

    return body.data;
  };

  let writes = 0;

  /** Logs a write, then waits, so the embedding jobs it starts don't pile up. */
  const wrote = async (message: string) => {
    writes += 1;
    console.log(message);
    await sleep(pauseMs);
  };

  const queryLatestTypes = async (
    kind: "propertyTypes" | "entityTypes",
    webId: string,
  ) => {
    const operation =
      kind === "propertyTypes" ? "queryPropertyTypes" : "queryEntityTypes";
    const paramsType =
      kind === "propertyTypes"
        ? "QueryPropertyTypesParams"
        : "QueryEntityTypesParams";

    const data = await graphql<Record<string, Record<string, OntologyType[]>>>(
      `query ($request: ${paramsType}!) { ${operation}(request: $request) }`,
      {
        request: {
          filter: {
            all: [
              { equal: [{ path: ["version"] }, { parameter: "latest" }] },
              { equal: [{ path: ["webId"] }, { parameter: webId }] },
            ],
          },
          temporalAxes: fullTransactionTimeAxis,
        },
      },
    );

    return new Map(
      (data[operation]?.[kind] ?? []).map((type) => [type.schema.title, type]),
    );
  };

  const queryEntitiesInWeb = async (
    webId: string,
    entityTypeBaseUrl: string,
    extraFilter: object[] = [],
  ) => {
    const data = await graphql<{
      queryEntities: { entities: SerializedEntity[] };
    }>(
      `
        query ($request: QueryEntitiesRequest!) {
          queryEntities(request: $request)
        }
      `,
      {
        request: {
          filter: {
            all: [
              {
                equal: [
                  { path: ["type", "baseUrl"] },
                  { parameter: entityTypeBaseUrl },
                ],
              },
              { equal: [{ path: ["webId"] }, { parameter: webId }] },
              { equal: [{ path: ["archived"] }, { parameter: false }] },
              ...extraFilter,
            ],
          },
          temporalAxes: currentTimeInstantTemporalAxes,
          includeDrafts: false,
          includePermissions: false,
        },
      },
    );

    return data.queryEntities.entities;
  };

  const { sessionAccount } = await graphql<{
    sessionAccount: { webId: string };
  }>(`
    query {
      sessionAccount {
        webId
      }
    }
  `);

  const webId = webIdFlag ?? sessionAccount.webId;

  console.log(
    `Seeding the company outreach flows into web ${webId} on ${apiUrl}, pausing ${pauseMs} ms after each write…`,
  );

  const existingPropertyTypes = await queryLatestTypes("propertyTypes", webId);
  const properties = {} as Record<PropertyKey, OntologyType>;

  for (const [key, { title, description, dataTypeId }] of Object.entries(
    propertyTypeDefinitions,
  ) as [PropertyKey, (typeof propertyTypeDefinitions)[PropertyKey]][]) {
    const existing = existingPropertyTypes.get(title);

    if (existing) {
      /*
       * Titles can be edited, so a property reused by title must still be the one this script created: the base URL
       * it was created at, from the title, and only its data type. Otherwise a flow could read another property.
       */
      const [only, ...others] = existing.schema.oneOf ?? [];
      if (
        !existing.metadata.recordId.baseUrl.endsWith(
          `/types/property-type/${slugifyTypeTitle(title)}/`,
        ) ||
        only?.$ref !== dataTypeId ||
        others.length > 0
      ) {
        throw new Error(
          `The property type titled "${title}" in this web isn't the one this script creates, so the flows can't use it: ${existing.metadata.recordId.baseUrl}. Rename it, or seed another web.`,
        );
      }

      properties[key] = existing;
      continue;
    }

    properties[key] = (
      await graphql<{ createPropertyType: OntologyType }>(
        `
          mutation (
            $webId: WebId!
            $propertyType: ConstructPropertyTypeParams!
          ) {
            createPropertyType(webId: $webId, propertyType: $propertyType)
          }
        `,
        {
          webId,
          propertyType: { title, description, oneOf: [{ $ref: dataTypeId }] },
        },
      )
    ).createPropertyType;

    await wrote(`Created property type ${title}.`);
  }

  const url = (key: PropertyKey) => properties[key].metadata.recordId.baseUrl;

  const existingEntityTypes = await queryLatestTypes("entityTypes", webId);
  let companyType = existingEntityTypes.get(companyTypeTitle);

  if (!companyType) {
    const propertyRefs = [
      blockProtocolPropertyTypes.name.propertyTypeId,
      blockProtocolPropertyTypes.description.propertyTypeId,
      ...Object.values(properties).map(({ schema }) => schema.$id),
    ];
    const baseUrls = [
      nameBaseUrl,
      descriptionBaseUrl,
      ...Object.values(properties).map(
        ({ metadata }) => metadata.recordId.baseUrl,
      ),
    ];

    companyType = (
      await graphql<{ createEntityType: OntologyType }>(
        `
          mutation ($webId: WebId!, $entityType: ConstructEntityTypeParams!) {
            createEntityType(webId: $webId, entityType: $entityType)
          }
        `,
        {
          webId,
          entityType: {
            title: companyTypeTitle,
            description:
              "A company we may write to, with the person to contact there.",
            type: "object",
            icon: "🏢",
            labelProperty: nameBaseUrl,
            properties: Object.fromEntries(
              baseUrls.map((baseUrl, index) => [
                baseUrl,
                { $ref: propertyRefs[index] },
              ]),
            ),
            required: [nameBaseUrl],
          },
        },
      )
    ).createEntityType;

    await wrote(`Created entity type ${companyTypeTitle}.`);
  }

  const existingNames = new Set(
    (
      await queryEntitiesInWeb(webId, companyType.metadata.recordId.baseUrl)
    ).map((entity) => entity.properties[nameBaseUrl]),
  );

  const missing = companies.filter(({ name }) => !existingNames.has(name));

  if (missing.length < companies.length) {
    console.log(
      `${companies.length - missing.length} of the ${companies.length} companies are already in the web.`,
    );
  }

  for (const company of missing) {
    const value = (propertyValue: string | number, dataTypeId: string) => ({
      value: propertyValue,
      metadata: { dataTypeId },
    });

    await graphql(
      `
        mutation (
          $webId: WebId
          $entityTypeIds: [VersionedUrl!]!
          $properties: PropertyObjectWithMetadata!
        ) {
          createEntity(
            webId: $webId
            entityTypeIds: $entityTypeIds
            properties: $properties
          )
        }
      `,
      {
        webId,
        entityTypeIds: [companyType.schema.$id],
        properties: {
          value: {
            [nameBaseUrl]: value(company.name, dataTypeIds.text),
            [descriptionBaseUrl]: value(company.description, dataTypeIds.text),
            [url("industry")]: value(company.industry, dataTypeIds.text),
            [url("size")]: value(company.size, dataTypeIds.number),
            [url("contactName")]: value(company.contactName, dataTypeIds.text),
            [url("contactEmail")]: value(
              company.contactEmail,
              dataTypeIds.email,
            ),
            ...(company.lastContacted === undefined
              ? {}
              : {
                  [url("lastContacted")]: value(
                    company.lastContacted,
                    dataTypeIds.date,
                  ),
                }),
          },
        },
      },
    );

    await wrote(`Created company ${company.name}.`);
  }

  const saveResultFields = "flowDefinitionEntityId isRunnable diagnostics";

  for (const definition of buildFlows(
    {
      company: companyType.metadata.recordId.baseUrl,
      contactEmail: url("contactEmail"),
      lastContacted: url("lastContacted"),
      size: url("size"),
    },
    names,
  )) {
    const { name } = definition;
    const matchingFlows = await queryEntitiesInWeb(
      webId,
      systemEntityTypes.flowDefinition.entityTypeBaseUrl,
      [{ equal: [{ path: ["properties", nameBaseUrl] }, { parameter: name }] }],
    );
    const existingFlow = matchingFlows.find(
      (flow) => flow.metadata.recordId.entityId === replaceFlowId,
    );

    if (replaceFlowId && !existingFlow) {
      throw new Error(
        `No flow named "${name}" with the selected entity ID was found in this web.`,
      );
    }
    if (!replaceFlowId && matchingFlows.length > 0) {
      throw new Error(
        `Flow name collision: "${name}" already exists. Review it independently, then use --only "${name}" --replace-flow <entity-id> to replace that specific flow.`,
      );
    }

    if (existingFlow) {
      /* Active schedules would run the replacement as the people who scheduled them, who haven't reviewed it. */
      const { queryEntities: activeSchedules } = await graphql<{
        queryEntities: { entities: SerializedEntity[] };
      }>(
        `
          query ($request: QueryEntitiesRequest!) {
            queryEntities(request: $request)
          }
        `,
        {
          request: {
            filter: {
              all: [
                {
                  equal: [
                    { path: ["type", "baseUrl"] },
                    {
                      parameter:
                        systemEntityTypes.flowSchedule.entityTypeBaseUrl,
                    },
                  ],
                },
                { equal: [{ path: ["archived"] }, { parameter: false }] },
                {
                  equal: [
                    {
                      path: [
                        "properties",
                        systemPropertyTypes.scheduleStatus.propertyTypeBaseUrl,
                      ],
                    },
                    { parameter: "active" },
                  ],
                },
                {
                  equal: [
                    { path: ["outgoingLinks", "rightEntity", "uuid"] },
                    {
                      parameter: extractEntityUuidFromEntityId(
                        existingFlow.metadata.recordId.entityId as EntityId,
                      ),
                    },
                  ],
                },
              ],
            },
            temporalAxes: currentTimeInstantTemporalAxes,
            includeDrafts: false,
            includePermissions: false,
          },
        },
      );

      if (activeSchedules.entities.length > 0) {
        throw new Error(
          `Flow "${name}" has ${activeSchedules.entities.length} active schedule(s). Pause them before replacing it, and review the new definition before resuming them.`,
        );
      }
    }

    let saved: FlowSaveResult;

    if (!existingFlow) {
      saved = (
        await graphql<{ createFlowDefinition: FlowSaveResult }>(
          `
            mutation ($webId: WebId!, $definition: JSONObject!) {
              createFlowDefinition(webId: $webId, definition: $definition) {
                ${saveResultFields}
              }
            }
          `,
          { webId, definition },
        )
      ).createFlowDefinition;

      await wrote(`Created flow "${name}".`);
    } else {
      saved = (
        await graphql<{ updateFlowDefinition: FlowSaveResult }>(
          `
            mutation (
              $flowDefinitionEntityId: EntityId!
              $expectedEditionId: EntityEditionId!
              $definition: JSONObject!
            ) {
              updateFlowDefinition(
                flowDefinitionEntityId: $flowDefinitionEntityId
                expectedEditionId: $expectedEditionId
                definition: $definition
              ) {
                ${saveResultFields}
              }
            }
          `,
          {
            flowDefinitionEntityId: existingFlow.metadata.recordId.entityId,
            expectedEditionId: existingFlow.metadata.recordId.editionId,
            definition,
          },
        )
      ).updateFlowDefinition;

      await wrote(`Replaced the definition of flow "${name}".`);
    }

    if (!saved.isRunnable) {
      console.warn(
        `Warning: flow "${name}" was saved, but the API says it can't run:\n${saved.diagnostics
          .filter(({ severity }) => severity === "error")
          .map(({ message }) => `  - ${message}`)
          .join("\n")}`,
      );
    }

    console.log(
      `  Open it from the Flows page, or at /@<shortname>/flows/${saved.flowDefinitionEntityId.split("~")[1]}/edit.`,
    );
  }

  console.log(`Done, with ${writes} writes.`);
};

const main = async () => {
  const unknownFlags = args.filter(
    (arg, index) =>
      arg.startsWith("--") &&
      ![...valueFlags, ...booleanFlags].includes(arg) &&
      !valueFlags.includes(args[index - 1] ?? ""),
  );

  if (unknownFlags.length > 0) {
    throw new Error(`Unknown option: ${unknownFlags.join(", ")}`);
  }

  const pauseFlag = getFlagValue("--pause-ms");
  const requestedPauseMs =
    pauseFlag === undefined ? defaultPauseMs : Number(pauseFlag);

  if (!Number.isFinite(requestedPauseMs)) {
    throw new Error("--pause-ms needs a number of milliseconds.");
  }

  if (requestedPauseMs < minPauseMs) {
    console.warn(
      `--pause-ms ${requestedPauseMs} is below the floor: pausing ${minPauseMs} ms instead.`,
    );
  }

  const pauseMs = Math.max(minPauseMs, requestedPauseMs);

  const webIdFlag = getFlagValue("--web-id");

  if (
    webIdFlag !== undefined &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      webIdFlag,
    )
  ) {
    throw new Error("--web-id needs the uuid of a web.");
  }

  const dataFlag = getFlagValue("--data");

  /* `yarn workspace` runs the script in the package's directory, so a relative path is from where yarn was run. */
  const companies = readCompanies(
    dataFlag !== undefined
      ? path.resolve(process.env.INIT_CWD ?? process.cwd(), dataFlag)
      : path.join(
          path.dirname(fileURLToPath(import.meta.url)),
          "flow-company-outreach/companies.json",
        ),
  );

  const onlyFlag = getFlagValue("--only");
  const names =
    onlyFlag === undefined
      ? flowNames
      : onlyFlag.split(",").map((name) => name.trim());
  const unknownNames = names.filter((name) => !flowNames.includes(name));

  if (unknownNames.length > 0) {
    throw new Error(
      `--only names flows this script doesn't have: ${unknownNames.join(", ")}. It has "${flowNames.join('", "')}".`,
    );
  }

  const replaceFlowId = getFlagValue("--replace-flow");
  if (replaceFlowId !== undefined) {
    if (!isEntityId(replaceFlowId)) {
      throw new Error("--replace-flow needs a flow entity ID.");
    }
    if (onlyFlag === undefined || names.length !== 1) {
      throw new Error("--replace-flow requires --only with one flow name.");
    }
  }

  if (args.includes("--dry-run")) {
    printDryRun(companies, pauseMs, names);
    return;
  }

  await seed({
    companies,
    pauseMs,
    webIdFlag,
    replaceFlowId,
    names,
  });
};

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
