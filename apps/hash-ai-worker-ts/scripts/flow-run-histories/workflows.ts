/** The workflow the recording worker runs, under the name the AI worker registers it with. */
export { runFlowWorkflow as runFlow } from "../../src/workflows/run-flow-workflow.js";

/** The shared workflow without the AI worker's wrapper, which is all the integration worker's `runFlow` runs. */
export { processFlowWorkflow } from "@local/hash-backend-utils/flows/process-flow-workflow";
