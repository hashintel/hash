/** The menu items the running plugins declare, as a menu shows them. */

import {
  pluginMenuItemId,
  type PluginMenuSubItem,
} from "./define-petrinaut-plugin";
import {
  type RunningPlugin,
  useRunningPluginsSelector,
} from "./running-plugins";

/** A declared menu item, with its label and what it does: an action or a submenu. */
export type PluginMenuEntry = {
  /** `<plugin id>.<key>`, unique among the entries. */
  readonly id: string;
  readonly label: string;
} & (
  | { readonly run: () => void; readonly items?: never }
  | { readonly items: readonly PluginMenuSubItem[]; readonly run?: never }
);

const menuEntriesOf = ({
  manifest,
  contributions,
}: RunningPlugin): readonly PluginMenuEntry[] =>
  Object.entries(manifest.menuItems ?? {}).flatMap(
    ([key, spec]): readonly PluginMenuEntry[] => {
      const item = contributions.menuItems?.[key];
      if (item === undefined || item.when === false) {
        return [];
      }
      const entry = {
        id: pluginMenuItemId(manifest.id, key),
        label: spec.label,
      };
      if (item.items === undefined) {
        return [{ ...entry, run: item.run }];
      }

      return item.items.length === 0 ? [] : [{ ...entry, items: item.items }];
    },
  );

/**
 * The menu items of every running plugin, in the host's order of plugins and
 * each manifest's order of keys. An item withheld with `when: false` and a
 * submenu with no row are left out. The Menu plugin shows them; a host that
 * draws its own menu reads them here.
 */
export const usePluginMenuItems = (): readonly PluginMenuEntry[] =>
  useRunningPluginsSelector((running) => running.flatMap(menuEntriesOf));
