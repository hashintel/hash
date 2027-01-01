import {
  definePetrinautPlugin,
  pluginService,
  type AccessApi,
} from "@hashintel/petrinaut/ui/plugin";

const brunchAccess = {
  document: "write",
  experiments: "write",
  editor: "write",
  windows: "write",
} as const;

/** What Brunch's chat, cards and controls reach inside the editor. */
export type BrunchEditorApi = AccessApi<typeof brunchAccess>;

/**
 * Brunch's editor plugin, as Petrinaut identifies it: its manifest, the access
 * it asks for, and the service through which it provides its `api` to Brunch's
 * cards. The panel registers it with the hook that renders the chat; the UI
 * reads its service by this same descriptor.
 */
export const brunchEditorPlugin = definePetrinautPlugin({
  id: "website.brunch",
  name: "Brunch",
  description:
    "Brunch's assistant: its chat, Ledger and Voice, with the open net, its experiments and the editor's navigation.",
  author: "HASH",
  access: brunchAccess,
  assistant: true,
  provides: pluginService<BrunchEditorApi>(),
});
