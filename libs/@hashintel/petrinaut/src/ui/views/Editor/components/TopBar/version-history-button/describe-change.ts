import type {
  NetChange,
  PetrinautCommands,
  PetrinautMutations,
} from "@hashintel/petrinaut-core";

/** What each edit did, as a reader of the list of changes would say it. */
const whatWasDone: Record<
  | keyof PetrinautMutations
  | keyof PetrinautCommands
  | "undo"
  | "redo"
  | "restore"
  | "setTitle",
  string
> = {
  addPlace: "Added a place",
  updatePlace: "Edited a place",
  updatePlacePosition: "Moved a place",
  removePlace: "Removed a place",
  addTransition: "Added a transition",
  updateTransition: "Edited a transition",
  updateTransitionPosition: "Moved a transition",
  removeTransition: "Removed a transition",
  addArc: "Added an arc",
  removeArc: "Removed an arc",
  updateArcWeight: "Edited an arc",
  updateArcType: "Edited an arc",
  updateArcPlace: "Moved an arc",
  addType: "Added a type",
  updateType: "Edited a type",
  removeType: "Removed a type",
  addTypeElement: "Edited a type",
  updateTypeElement: "Edited a type",
  removeTypeElement: "Edited a type",
  moveTypeElement: "Edited a type",
  addDifferentialEquation: "Added an equation",
  updateDifferentialEquation: "Edited an equation",
  removeDifferentialEquation: "Removed an equation",
  addParameter: "Added a parameter",
  updateParameter: "Edited a parameter",
  removeParameter: "Removed a parameter",
  addScenario: "Added a scenario",
  updateScenario: "Edited a scenario",
  removeScenario: "Removed a scenario",
  addMetric: "Added a metric",
  updateMetric: "Edited a metric",
  removeMetric: "Removed a metric",
  addConstraint: "Added a constraint",
  updateConstraint: "Edited a constraint",
  removeConstraint: "Removed a constraint",
  addComponent: "Added a component",
  updateComponent: "Edited a component",
  removeComponent: "Removed a component",
  addComponentInstance: "Placed a component",
  updateComponentInstance: "Edited an instance",
  updateComponentInstancePosition: "Moved an instance",
  removeComponentInstance: "Removed an instance",
  addFusion: "Fused places",
  removeFusion: "Removed a fusion",
  addFusionMember: "Edited a fusion",
  removeFusionMember: "Edited a fusion",
  replaceFusionMember: "Edited a fusion",
  setImplementation: "Chose an implementation",
  deleteItemsByIds: "Deleted a selection",
  commitNodePositions: "Moved a selection",
  applyClipboardPaste: "Pasted",
  applyAutoLayout: "Laid out the net",
  undo: "Undid a change",
  redo: "Redid a change",
  restore: "Brought back a version",
  setTitle: "Renamed the net",
};

/**
 * What a change did, in a few words. A change that does not say is the one
 * the net started with, or one another program made.
 */
export const describeChange = (
  { action }: NetChange,
  isFirst: boolean,
): string => {
  if (action !== undefined && Object.hasOwn(whatWasDone, action)) {
    return whatWasDone[action as keyof typeof whatWasDone];
  }
  return isFirst && action === undefined ? "First version" : "Edited the net";
};
