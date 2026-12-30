import { use } from "react";

import { Button, Kbd, Menu, type MenuItem } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { MenuIcon } from "@hashintel/ds-icons";
import {
  generatePetrinautId,
  inlineImports,
  type DocumentFormat,
} from "@hashintel/petrinaut-core";

import { CompositionContext } from "../../../../react/document/composition-context";
import { SDCPNContext } from "../../../../react/document/sdcpn-context";
import { useIsReadOnly } from "../../../../react/editing/use-is-read-only";
import { NetManagementContext } from "../../../../react/host/net-management-context";
import { usePetrinautNavigate } from "../../../../react/navigation/navigation";
import { type PluginMenuEntry, usePluginMenuItems } from "../../../plugin";
import { exportSDCPN } from "../../../views/Editor/shared/file-io/export-sdcpn";
import { exportTikZ } from "../../../views/Editor/shared/file-io/export-tikz";
import {
  autoLayoutShortcut,
  useAutoLayoutAndFrame,
} from "../../../views/Editor/shared/use-auto-layout-and-frame";

/** Room for a long row, such as a net's title beside when it last changed. */
const pluginSubmenuStyle = css({
  "--dropdown-max-width": "min(600px, 70vw)",
  "--dropdown-max-height": "min(800px, 80vh)",
});

const rowLabelStyle = css({
  minWidth: "0",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const exportFormats: { format: DocumentFormat; label: string }[] = [
  { format: "yaml", label: "YAML" },
  { format: "json", label: "JSON" },
];

/** A plugin's item as the menu draws it. Row ids carry the item's, so two submenus may reuse one. */
const menuItemOf = (entry: PluginMenuEntry): MenuItem =>
  entry.items === undefined
    ? { id: entry.id, text: entry.label, onClick: entry.run }
    : {
        id: entry.id,
        text: entry.label,
        subMenu: { className: pluginSubmenuStyle },
        subItems: entry.items.map((row) => ({
          id: `${entry.id}.${row.id}`,
          text: <span className={rowLabelStyle}>{row.label}</span>,
          suffix: row.detail,
          onClick: row.run,
        })),
      };

/**
 * The menu button of the top bar. Its menu lists the items plugins declare,
 * then the editor's own: Export, Layout, User settings and Docs.
 */
export const EditorMenu = () => {
  const { petriNetDefinition } = use(SDCPNContext);
  const { title } = use(NetManagementContext);
  const { libraries } = use(CompositionContext);
  const navigate = usePetrinautNavigate();
  // Auto-layout moves nodes, which a read-only net rejects, so the menu would
  // otherwise offer an item that silently does nothing.
  const isReadOnly = useIsReadOnly();
  const autoLayoutAndFrame = useAutoLayoutAndFrame();
  const pluginItems = usePluginMenuItems();

  const items: MenuItem[] = [
    ...pluginItems.map(menuItemOf),
    {
      id: "export",
      text: "Export",
      subItems: [
        ...exportFormats.flatMap(({ format, label }) => [
          {
            id: `export-${format}`,
            text: label,
            onClick: () => exportSDCPN({ petriNetDefinition, title, format }),
          },
          {
            id: `export-${format}-without-visuals`,
            text: `${label} without visual info`,
            onClick: () =>
              exportSDCPN({
                petriNetDefinition,
                title,
                removeVisualInfo: true,
                format,
              }),
          },
        ]),
        // Offered where there is something to inline: the document with what
        // it takes from its libraries made its own, so it reads without them.
        ...((petriNetDefinition.imports ?? []).length > 0
          ? exportFormats.map(({ format, label }) => ({
              id: `export-${format}-inlined`,
              text: `${label} with imports inlined`,
              onClick: () =>
                exportSDCPN({
                  petriNetDefinition: inlineImports(
                    petriNetDefinition,
                    libraries,
                    generatePetrinautId,
                  ),
                  title,
                  format,
                }),
            }))
          : []),
        {
          id: "export-tikz",
          text: "TikZ",
          onClick: () => exportTikZ({ petriNetDefinition, title }),
        },
      ],
    },
    ...(isReadOnly
      ? []
      : [
          {
            id: "layout",
            text: "Layout",
            suffix: <Kbd keys={autoLayoutShortcut} />,
            onClick: () => {
              void autoLayoutAndFrame();
            },
          },
        ]),
    {
      id: "user-settings",
      text: "User settings",
      suffix: <Kbd keys="mod+," />,
      onClick: () =>
        navigate(
          { overlay: { type: "user-settings", section: "general" } },
          { cause: "user", action: "overlay" },
        ),
    },
    {
      id: "docs",
      text: "Docs",
      onClick: () => {
        window.open(
          "https://github.com/hashintel/hash/tree/main/libs/%40hashintel/petrinaut/docs",
          "_blank",
          "noopener,noreferrer",
        );
      },
    },
  ];

  return (
    <Menu
      trigger={
        <Button
          aria-label="Menu"
          size="sm"
          variant="ghost"
          tooltip="Menu"
          prefix={<MenuIcon size={16} duration={200} />}
        />
      }
      items={items}
    />
  );
};
