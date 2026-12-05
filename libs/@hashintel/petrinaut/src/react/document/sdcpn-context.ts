import { createContext } from "react";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  type PetrinautExtensionSettings,
  type SDCPN,
  type SelectionItemType,
} from "@hashintel/petrinaut-core";

import { useSelected, type Published } from "../shared/select-from-context";

/**
 * Which kind of item an id names in a net of the document. An id is unique
 * in its net only, so a caller that knows the net names it: `null` for the
 * root net, or the id of a component. Without a net the id is looked for in
 * every net, the root net first.
 */
export type ItemTypeLookup = (
  id: string,
  componentId?: string | null,
) => SelectionItemType | null;

/**
 * The open document and what the instance says about it.
 *
 * Nothing the host owns is in here: its title, its list of nets and its
 * callbacks are in `NetManagementContext`. A host may change those on every
 * edit, and almost every part of the editor reads this context.
 */
export type SDCPNContextValue = {
  petriNetId: string | null;
  petriNetDefinition: SDCPN;
  readonly: boolean;
  extensions: PetrinautExtensionSettings;
  getItemType: ItemTypeLookup;
};

const DEFAULT_CONTEXT_VALUE: SDCPNContextValue = {
  petriNetId: null,
  petriNetDefinition: {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [],
    componentInstances: [],
  },
  readonly: true,
  extensions: DEFAULT_PETRINAUT_EXTENSIONS,
  getItemType: () => null,
};

export const SDCPNContext = createContext<SDCPNContextValue>(
  DEFAULT_CONTEXT_VALUE,
);

/** Where `SDCPNProvider` publishes the context value for {@link useSDCPNState}. */
export const SDCPNPublishedContext =
  createContext<Published<SDCPNContextValue>>(null);

/**
 * One part of the open document's context. The reader renders when that part
 * changes, where `use(SDCPNContext)` renders it for every edit.
 *
 * ```tsx
 * const readonly = useSDCPNState((document) => document.readonly);
 * ```
 */
export const useSDCPNState = <Selected>(
  select: (document: SDCPNContextValue) => Selected,
): Selected => useSelected(SDCPNContext, SDCPNPublishedContext, select);
