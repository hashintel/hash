import { useState } from "react";

import {
  definePetrinautPlugin,
  type PluginHook,
  useStore,
} from "@hashintel/petrinaut/ui/plugin";

import { formatRelativeTime } from "./plugin/format-relative-time";
import { ImportErrorDialog } from "./plugin/import-error-dialog";
import { importNet } from "./plugin/import-net";

const NetsPlugin = definePetrinautPlugin({
  id: "website.nets",
  name: "Nets",
  description:
    "New, Open and Import in the menu, over the nets this browser keeps.",
  author: "HASH",
  access: { nets: "write" },
  menuItems: {
    new: { label: "New" },
    open: { label: "Open" },
    import: { label: "Import" },
  },
  root: true,
});

const emptyNet = {
  title: "Untitled",
  petriNetDefinition: {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    components: [],
    componentInstances: [],
  },
};

const useNetsPlugin: PluginHook<typeof NetsPlugin> = (api) => {
  const nets = useStore(api.nets.existing);
  const [importError, setImportError] = useState<string | null>(null);

  const createEmptyNet = () => api.nets.create(emptyNet);

  const importFromFile = async () => {
    const imported = await importNet();
    if (!imported) {
      return; // The file picker was cancelled.
    }
    if (!imported.ok) {
      setImportError(imported.error);
      return;
    }
    api.nets.create(imported.net, { frame: imported.laidOut });
  };

  return {
    menuItems: {
      new: { run: createEmptyNet },
      open: {
        items: nets.map((net) => ({
          id: net.netId,
          label: net.title,
          detail: formatRelativeTime(net.lastUpdated),
          run: () => api.nets.open(net.netId),
        })),
      },
      import: {
        run: () => {
          void importFromFile();
        },
      },
    },
    root:
      importError === null ? null : (
        <ImportErrorDialog
          message={importError}
          onClose={() => setImportError(null)}
          onCreateEmpty={createEmptyNet}
        />
      ),
    overlay: importError !== null,
  };
};

/**
 * New, Open and Import in the editor's menu, and the dialog that reports a
 * file the import refused.
 */
export const netsPlugin = NetsPlugin(useNetsPlugin);
