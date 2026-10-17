import { use } from "react";

import { Button } from "@hashintel/ds-components";
import { css, cva, cx } from "@hashintel/ds-helpers/css";

import { usePetrinautNavigation } from "../../../../react/navigation";
import { EditorContext } from "../../../../react/state/editor-context";
import { UserSettingsContext } from "../../../../react/state/user-settings-context";
import { VIEWPORT_CONTROLS_OFFSET } from "../../../constants/ui";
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
        transition: "[right 150ms ease-in-out, bottom 150ms ease-in-out]",
      },
    },
  },
});

const blurredBackground = css({ backdropFilter: "[blur(10px)]" });

/**
 * 25 px square: between the design system's xs (24) and sm (28) buttons, and
 * under the 32 px play bar buttons so this column stays the quieter one.
 */
const viewportButtonStyle = css({
  width: "[25px]",
  minWidth: "[25px]",
  height: "[25px]",
  paddingX: "[0]",
  paddingY: "[0]",
});

export const ViewportControls: React.FC = () => {
  const presentation = usePetrinautPresentation();
  const navigation = usePetrinautNavigation();
  const { enableExperimentalIconPack } = use(UserSettingsContext);
  const isSettingsOpen =
    navigation.state.overlay?.type === "user-settings" ||
    navigation.state.overlay?.type === "viewport-settings";
  const chromeBackground = cx(
    viewportButtonStyle,
    presentation.blurredChrome ? blurredBackground : undefined,
  );
  // Fit view goes through the canvas controller like the zooms: these
  // controls sit above the renderer contract and must not reach for a
  // renderer's own API.
  const { fitView, zoomIn, zoomOut } = useCanvasController();
  const { collapseAllPanels, isPanelAnimating } = use(EditorContext);

  // Unlike the bottom toolbar, this column fits above a collapsed Voice dock.
  const insets = useCanvasInsets({ aboveCollapsedDock: true });
  const rightOffset = VIEWPORT_CONTROLS_OFFSET + insets.right;
  const bottomOffset = VIEWPORT_CONTROLS_OFFSET + insets.bottom;

  return (
    <div
      className={`${containerStyle} ${animatingStyle({
        animating: isPanelAnimating,
      })}`}
      style={{ right: rightOffset, bottom: bottomOffset }}
    >
      <Button
        size="sm"
        variant="subtle"
        aria-label="Zoom in"
        tooltip="Zoom in"
        tooltipOptions={{ position: "left" }}
        iconName="plus"
        className={chromeBackground}
        onClick={zoomIn}
      />
      <Button
        size="sm"
        variant="subtle"
        aria-label="Zoom out"
        tooltip="Zoom out"
        tooltipOptions={{ position: "left" }}
        iconName="dash"
        className={chromeBackground}
        onClick={zoomOut}
      />
      <Button
        size="sm"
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
      {presentation.showViewportSettings ? (
        <Button
          size="sm"
          variant="subtle"
          aria-label="Fullscreen"
          tooltip="Fullscreen"
          tooltipOptions={{ position: "left" }}
          iconName="expand"
          className={chromeBackground}
          onClick={collapseAllPanels}
        />
      ) : null}
      {presentation.showViewportSettings ? (
        <Button
          size="sm"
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
      ) : null}
      {presentation.showViewportSettings ? (
        <Button
          size="sm"
          variant="subtle"
          aria-label="Viewport settings"
          tooltip="Viewport settings"
          tooltipOptions={{ position: "left" }}
          {...(enableExperimentalIconPack
            ? {
                prefix: (
                  <SettingsIcon
                    size={14}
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
      ) : null}
      <PluginToolbarItems
        place="viewport-controls"
        buttonClassName={chromeBackground}
      />
    </div>
  );
};
