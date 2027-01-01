/**
 * The HASH agent's tools by name, as its stored conversations hold them. A conversation keeps the calls it made when
 * the agent offered other tools, so this is every tool the agent can offer, not those it offers now.
 */
import { brunchTools } from "@hashintel/brunch-agent";

export const hashToolNames = [
  brunchTools.activateSkill,
  brunchTools.readSkillResource,
  brunchTools.ledgerCommit,
  brunchTools.ledgerQuery,
] as const;
