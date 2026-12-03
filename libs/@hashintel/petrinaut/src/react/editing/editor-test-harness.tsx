import { use, type ReactNode } from "react";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  createJsonDocHandle,
  createPetrinaut,
  type Petrinaut,
  type PetrinautRules,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { PetrinautInstanceContext } from "../document/instance-context";
import {
  SDCPNContext,
  type SDCPNContextValue,
} from "../document/sdcpn-context";
import {
  SimulationContext,
  type SimulationState,
  DEFAULT_SIMULATION_CONTEXT,
} from "../simulation/context";
import { EditorContext, type EditorActions } from "../state/editor-context";

export const emptySdcpn: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

/** The editor's default state, in the given mode, with the given way to select. */
const EditorInMode = ({
  globalMode,
  setSelection,
  children,
}: {
  globalMode: "edit" | "simulate";
  setSelection: EditorActions["setSelection"] | undefined;
  children: ReactNode;
}) => {
  const editor = use(EditorContext);
  return (
    <EditorContext
      value={{
        ...editor,
        globalMode,
        setSelection: setSelection ?? editor.setSelection,
      }}
    >
      {children}
    </EditorContext>
  );
};

/**
 * The net the editor shows, by its component. Its lists stay empty: the
 * hooks under test read which net is open, not what it holds.
 */
const OpenNet = ({
  activeComponentId,
  setActiveComponentId,
  children,
}: {
  activeComponentId: string | null;
  setActiveComponentId: ((componentId: string | null) => void) | undefined;
  children: ReactNode;
}) => {
  const activeNet = use(ActiveNetContext);
  return (
    <ActiveNetContext
      value={{
        ...activeNet,
        activeComponentId,
        setActiveComponentId:
          setActiveComponentId ?? activeNet.setActiveComponentId,
      }}
    >
      {children}
    </ActiveNetContext>
  );
};

export type WrapperOptions = {
  sdcpn?: SDCPN;
  readonly?: boolean;
  rules?: PetrinautRules;
  globalMode?: "edit" | "simulate";
  simulationState?: SimulationState;
  /** The component the editor shows. The root net when left out. */
  activeComponentId?: string | null;
  /** What the hook under test calls to open another net. */
  setActiveComponentId?: (componentId: string | null) => void;
  /** What the hook under test calls to change the selection. */
  setSelection?: EditorActions["setSelection"];
};

/**
 * An instance over a document, and a wrapper that gives a hook under test the
 * instance, the document as it starts, the net that is open, a simulation in
 * the given state and the editor in the given mode.
 */
export const createWrapper = (options: WrapperOptions = {}) => {
  const {
    sdcpn: initialSdcpn = emptySdcpn,
    readonly = false,
    rules,
    globalMode = "edit",
    simulationState = "NotRun",
    activeComponentId = null,
    setActiveComponentId,
    setSelection,
  } = options;

  const instance: Petrinaut = createPetrinaut({
    document: createJsonDocHandle({ initial: structuredClone(initialSdcpn) }),
    rules,
  });

  const sdcpnContextValue: SDCPNContextValue = {
    petriNetId: "test-net",
    petriNetDefinition: instance.definition.get(),
    readonly,
    extensions: DEFAULT_PETRINAUT_EXTENSIONS,
    getItemType: () => null,
  };

  const Wrapper = ({ children }: { children: ReactNode }) => (
    <PetrinautInstanceContext value={instance}>
      <SDCPNContext value={sdcpnContextValue}>
        <SimulationContext
          value={{ ...DEFAULT_SIMULATION_CONTEXT, state: simulationState }}
        >
          <OpenNet
            activeComponentId={activeComponentId}
            setActiveComponentId={setActiveComponentId}
          >
            <EditorInMode globalMode={globalMode} setSelection={setSelection}>
              {children}
            </EditorInMode>
          </OpenNet>
        </SimulationContext>
      </SDCPNContext>
    </PetrinautInstanceContext>
  );

  return { Wrapper, instance };
};
