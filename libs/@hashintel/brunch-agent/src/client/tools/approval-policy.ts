/**
 * Which answers Brunch's approval gate offers for a tool, and what it tells the
 * agent when a call is stopped or refused. Kept free of UI so the panel can
 * read the options without importing the approval widgets.
 */

import { brunchTools } from "@hashintel/brunch-agent";

import type { ApprovalOptionKind } from "../thread/view";
import type { AiCommandActionName } from "@hashintel/petrinaut-core";

/** Where a call stands at the approval gate; `null` from `approvalState` means it is past it. */
export type ToolApprovalState = "awaiting" | "refused";

/** The answers that give no standing consent, which is all a save may offer. */
type OneTimeApprovalOptionKind = Exclude<ApprovalOptionKind, "allow-always">;

type ApprovalPolicy<Kind extends ApprovalOptionKind = ApprovalOptionKind> = {
  readonly options: readonly Kind[];
  readonly stoppedReason: string;
  readonly deniedReason: string;
};

const destructiveEditPolicy: ApprovalPolicy = {
  options: ["allow-once", "allow-always", "reject-once"],
  stoppedReason: "The destructive edit was stopped before approval.",
  deniedReason: "The user denied this destructive edit.",
};

/**
 * The person decides each time when work in progress becomes the version
 * others see, so Always allow never covers a save.
 */
const savePolicy: ApprovalPolicy<OneTimeApprovalOptionKind> = {
  options: ["allow-once", "reject-once"],
  stoppedReason: "The save was stopped before approval; nothing was saved.",
  deniedReason: "The user declined this save; nothing was saved.",
};

export const layoutToolName = "applyAutoLayout" satisfies AiCommandActionName;

/**
 * An auto layout the agent asks about first moves the person's arrangement,
 * which they decide on each time, so Always allow never covers it.
 */
const layoutPolicy: ApprovalPolicy<OneTimeApprovalOptionKind> = {
  options: ["allow-once", "reject-once"],
  stoppedReason:
    "The auto layout was stopped before approval; nothing changed.",
  deniedReason: "The user declined the auto layout; nothing changed.",
};

export const policyFor = (toolName: string): ApprovalPolicy =>
  toolName === brunchTools.appSaveNet
    ? savePolicy
    : toolName === layoutToolName
      ? layoutPolicy
      : destructiveEditPolicy;

export const offers = (toolName: string, kind: ApprovalOptionKind) =>
  policyFor(toolName).options.includes(kind);

/** The answers a call of `toolName` awaiting approval offers, by the same policy the coordinator applies. */
export const approvalOptionsFor = (
  toolName: string,
): readonly ApprovalOptionKind[] => policyFor(toolName).options;
