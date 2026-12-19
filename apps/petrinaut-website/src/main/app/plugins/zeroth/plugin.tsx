import { useEffect, useState } from "react";

import {
  definePetrinautPlugin,
  type PluginHook,
  useStore,
} from "@hashintel/petrinaut/ui/plugin";

import { createZerothBridge, type ZerothBridge } from "./plugin/bridge";
import { createZerothFileSync } from "./plugin/file-sync";
import { ZerothFileView } from "./plugin/zeroth-file-view";
import { ZerothPanel } from "./plugin/zeroth-panel";
import { ZerothStatusButton } from "./plugin/zeroth-status-button";

const ZerothPlugin = definePetrinautPlugin({
  id: "website.zeroth",
  name: "Zeroth",
  description:
    "Connects the editor to the Zeroth CLI running on this computer, through a small bridge window the CLI serves, and shows the open net as the Zeroth file the CLI writes from it.",
  author: "HASH",
  access: { document: "read" },
  settings: {
    showConnection: {
      type: "boolean",
      default: false,
      label: "Show Zeroth connection",
      description:
        "Add a Zeroth button to the top bar and a Zeroth tab to the bottom panel, to connect to the Zeroth CLI on this computer. While connected, the open net is sent to that CLI after each change.",
    },
  },
  topBarItems: { status: { place: "top-bar-end" } },
  bottomPanelViews: {
    zeroth: {
      title: "Zeroth",
      tooltip:
        "The connection to the Zeroth CLI on this computer, and the open net as a Zeroth file.",
    },
  },
});

let pageBridge: ZerothBridge | undefined;

/** The page's one bridge: a second editor on the page shares the same window. */
const bridgeOfPage = (): ZerothBridge => {
  pageBridge ??= createZerothBridge(window);
  return pageBridge;
};

const useZerothPlugin: PluginHook<typeof ZerothPlugin> = (api) => {
  const shown = api.settings.get("showConnection");
  const bridge = bridgeOfPage();
  const connection = useStore(bridge.connection);
  const [fileSync] = useState(() => createZerothFileSync(bridge, window));
  const file = useStore(fileSync.file);
  const { net } = api.document;

  // The CLI is outside React: the net goes to it while the plugin is shown.
  useEffect(
    () => (shown ? fileSync.watch(net) : undefined),
    [fileSync, net, shown],
  );

  return {
    topBarItems: {
      status: shown ? (
        <ZerothStatusButton
          connection={connection}
          onConnect={bridge.connect}
          onDisconnect={bridge.disconnect}
        />
      ) : null,
    },
    bottomPanelViews: {
      zeroth: {
        when: shown,
        content: (
          <ZerothPanel
            connection={connection}
            onConnect={bridge.connect}
            onDisconnect={bridge.disconnect}
          >
            <ZerothFileView state={file} />
          </ZerothPanel>
        ),
      },
    },
  };
};

/**
 * The connection to the Zeroth CLI on this computer: a button in the top bar
 * and a tab in the bottom panel, once switched on in User settings. While
 * connected, the tab shows the open net as the Zeroth file the CLI writes.
 */
export const zerothPlugin = ZerothPlugin(useZerothPlugin);
