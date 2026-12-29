import {
  definePetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import { exampleList } from "./plugin/example-list";

const ExamplesPlugin = definePetrinautPlugin({
  id: "website.examples",
  name: "Examples",
  description:
    "Load example in the menu: the nets Petrinaut ships and this website's own models.",
  author: "HASH",
  access: { nets: "write" },
  menuItems: { "load-example": { label: "Load example" } },
});

const useExamplesPlugin: PluginHook<typeof ExamplesPlugin> = (api) => ({
  menuItems: {
    "load-example": {
      items: exampleList.map((example) => ({
        id: example.id,
        label: example.label,
        run: () => {
          example.load().then(
            (net) => api.nets.create(net),
            (error: unknown) => {
              api.errors.capture(error);
              api.notifications.add({
                message: `Could not load the example "${example.label}"`,
                tone: "error",
              });
            },
          );
        },
      })),
    },
  },
});

/** "Load example" in the editor's menu: each row opens a copy of an example net. */
export const examplesPlugin = ExamplesPlugin(useExamplesPlugin);
