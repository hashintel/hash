/**
 * Test-only stand-ins for the HASH agent's packaged skills. Only the Flue
 * build reads a `SKILL.md`, so a test that loads the agent in process imports
 * this module before it imports the agent; the tests that use it don't depend
 * on the skills' content.
 */
import { vi } from "vitest";

vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/eliciting/SKILL.md",
  () => ({
    default: {
      name: "eliciting",
      description: "Eliciting.",
      instructions: ".",
    },
  }),
);
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/modelling/SKILL.md",
  () => ({
    default: {
      name: "modelling",
      description: "Modelling.",
      instructions: ".",
    },
  }),
);
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/petrinaut/SKILL.md",
  () => ({
    default: {
      name: "petrinaut",
      description: "Petrinaut.",
      instructions: ".",
    },
  }),
);
vi.mock(
  "@hashintel/brunch-agent/agent/hash-guidance/skills/hash-graph/SKILL.md",
  () => ({
    default: {
      name: "hash-graph",
      description: "HASH graph.",
      instructions: ".",
    },
  }),
);
