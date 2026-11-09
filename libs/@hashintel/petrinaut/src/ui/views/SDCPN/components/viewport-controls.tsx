import { use } from "react";

import { Button } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { usePetrinautNavigation } from "../../../../react/navigation";
import { EditorContext } from "../../../../react/state/editor-context";
import { UserSettingsContext } from "../../../../react/state/user-settings-context";
import { VIEWPORT_CONTROLS_OFFSET } from "../../../constants/ui";
import { useDock } from "../../../dock/dock-context";
import { SettingsIcon } from "../../../experimental-icons";
import { useCanvasInsets } from "../../../hooks/use-canvas-insets";
import { PluginToolbarItems } from "../../../plugins/plugin-outlets";
import { usePetrinautPresentation } from "../../shared/presentation-context";
import { useCanvasController } from "../canvas-renderer";

const containerStyle = css({
  position: "absolute",
  display: "flex",
  flexDirection: "column",
  gap: "[2px]",
  zIndex: "[900]",
});

const animatingStyle = cva({
  base: {},
  variants: {
    animating: {
      true: {
        transition:
          "[right 220ms cubic-bezier(0.16, 1, 0.3, 1), bottom 220ms cubic-bezier(0.16, 1, 0.3, 1)]",
      },
    },
  },
});

const blurredBackground = css({ backdropFilter: "[blur(10px)]" });

export const ViewportControls: React.FC = () => {
  const presentation = usePetrinautPresentation();
  const navigation = usePetrinautNavigation();
  const { enableExperimentalIconPack, showAnimations } =
    use(UserSettingsContext);
  const isSettingsOpen =
    navigation.state.overlay?.type === "user-settings" ||
    navigation.state.overlay?.type === "viewport-settings";
  const chromeBackground = presentation.blurredChrome
    ? blurredBackground
    : undefined;
  // Fit view goes through the canvas controller like the zooms: these
  // controls sit above the renderer contract and must not reach for a
  // renderer's own API.
  const { fitView, zoomIn, zoomOut } = useCanvasController();
  const { clearSelection, setSearchOpen } = use(EditorContext);
  const dock = useDock();
  const enterFullscreen = () => {
    clearSelection();
    setSearchOpen(false);
    dock.actions.closeAllDocks();
  };

  // Unlike the bottom toolbar, this column fits above a collapsed Voice dock.
  const insets = useCanvasInsets({ aboveCollapsedDock: true });
  const rightOffset = VIEWPORT_CONTROLS_OFFSET + insets.right;
  const bottomOffset = VIEWPORT_CONTROLS_OFFSET + insets.bottom;

  return (
    <div
      className={`${containerStyle} ${animatingStyle({
        animating: showAnimations,
      })}`}
      style={{ right: rightOffset, bottom: bottomOffset }}
    >
      <Button
        size="xs"
        variant="subtle"
        aria-label="Zoom in"
        tooltip="Zoom in"
        tooltipOptions={{ position: "left" }}
        iconName="plus"
        className={chromeBackground}
        onClick={zoomIn}
      />
      <Button
        size="xs"
        variant="subtle"
        aria-label="Zoom out"
        tooltip="Zoom out"
        tooltipOptions={{ position: "left" }}
        iconName="dash"
        className={chromeBackground}
        onClick={zoomOut}
      />
      <Button
        size="xs"
        variant="subtle"
        aria-label="Fit view"
        tooltip="Fit view"
        tooltipOptions={{ position: "left" }}
        iconName="collapse"
        className={chromeBackground}
        onClick={() => {
          void fitView();
        }}
      />
      {presentation.showViewportSettings && (
        <>
          <Button
            size="xs"
            variant="subtle"
            aria-label="Fullscreen"
            tooltip="Fullscreen"
            tooltipOptions={{ position: "left" }}
            iconName="expand"
            className={chromeBackground}
            onClick={enterFullscreen}
          />
          <Button
            size="xs"
            variant="subtle"
            aria-label="Lock view"
            tooltip="Lock view"
            tooltipOptions={{ position: "left" }}
            iconName="lockOpen"
            className={chromeBackground}
            onClick={() => {
              // Placeholder for future lock view functionality
            }}
          />
          <Button
            size="xs"
            variant="subtle"
            aria-label="Viewport settings"
            tooltip="Viewport settings"
            tooltipOptions={{ position: "left" }}
            {...(enableExperimentalIconPack
              ? {
                  prefix: (
                    <SettingsIcon
                      size={12}
                      open={isSettingsOpen}
                      duration={240}
                    />
                  ),
                }
              : { iconName: "gear" })}
            className={chromeBackground}
            onClick={() =>
              navigation.navigate(
                { overlay: { type: "user-settings", section: "viewport" } },
                { cause: "user", action: "overlay" },
              )
            }
          />
        </>
      )}
      <PluginToolbarItems
        place="viewport-controls"
        buttonClassName={chromeBackground}
      />
    </div>
  );
};
