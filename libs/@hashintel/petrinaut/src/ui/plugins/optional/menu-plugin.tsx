import { definePetrinautPlugin } from "../../plugin";
import { EditorMenu } from "./menu-plugin/editor-menu";

/**
 * The menu button of the top bar. A host passes it first in `<Petrinaut
 * plugins>`, so the button comes before what other plugins put there.
 */
export const menuPlugin = definePetrinautPlugin(
  {
    id: "hash.menu",
    name: "Menu",
    description:
      "The menu button of the top bar. Its menu lists the items plugins declare, then Export, Layout, User settings and Docs.",
    author: "HASH",
    // The menu is the way to User settings, where a plugin is switched back on.
    required: true,
    topBarItems: { menu: { place: "top-bar-start" } },
  },
  { topBarItems: { menu: <EditorMenu /> } },
);
