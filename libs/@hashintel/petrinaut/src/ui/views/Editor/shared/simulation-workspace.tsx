import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";

import { css } from "@hashintel/ds-helpers/css";

import { useElementSize } from "../../../../react/hooks/use-element-size";
import { usePetrinautNavigation } from "../../../../react/navigation";
import { EditorContext } from "../../../../react/state/editor-context";
import { UserSettingsContext } from "../../../../react/state/user-settings-context";
import {
  MAX_PROPERTIES_PANEL_WIDTH,
  MIN_PROPERTIES_PANEL_WIDTH,
} from "../../../constants/ui";
import { ResizeHandle } from "../../../resize/resize-handle";

const SimulationWorkspaceContext = createContext<
  HTMLElement | null | undefined
>(undefined);

export const useSimulationWorkspaceContainer = () =>
  use(SimulationWorkspaceContext);

/**
 * A visible panel that wants the properties panel's width (the right panel
 * of edit mode) registers here. While any such panel is up, the slot takes
 * `propertiesPanelWidth` and the resize handle writes back to it, so the two
 * right panels share one width setting. Returns the unregister function.
 */
export const SimulationPanelWidthContext = createContext<
  (id: string) => () => void
>(() => () => {});

export const SimulationWorkspace = ({ children }: { children: ReactNode }) => {
  const workspaceRef = useRef<HTMLDivElement>(null);
  const workspaceSize = useElementSize(workspaceRef);
  const [preferredWidth, setPreferredWidth] = useState<number | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [propertiesWidthPanels, setPropertiesWidthPanels] = useState<
    readonly string[]
  >([]);
  const registerPropertiesWidth = useCallback((id: string) => {
    setPropertiesWidthPanels((ids) => [...ids, id]);
    return () =>
      setPropertiesWidthPanels((ids) => ids.filter((other) => other !== id));
  }, []);
  const usesPropertiesWidth = propertiesWidthPanels.length > 0;
  const { propertiesPanelWidth, setPropertiesPanelWidth } = use(EditorContext);
  const { state } = usePetrinautNavigation();
  const { showAnimations } = use(UserSettingsContext);
  const fullscreen =
    state.mode === "simulate" && state.simulatePresentation === "fullscreen";
  const location = `${state.mode}/${state.simulateView}/${state.simulateResource?.type}/${state.simulateResource?.id}/${state.overlay?.type}`;
  const [presentation, setPresentation] = useState({
    location,
    fullscreen,
    animate: false,
  });
  if (
    presentation.location !== location ||
    presentation.fullscreen !== fullscreen
  ) {
    setPresentation({
      location,
      fullscreen,
      animate: presentation.location === location,
    });
  }
  const workspaceWidth = workspaceSize?.width ?? 0;
  const fitWidth = Math.max(
    0,
    workspaceWidth - Math.min(280, workspaceWidth * 0.4),
  );
  const maxWidth = usesPropertiesWidth
    ? Math.min(MAX_PROPERTIES_PANEL_WIDTH, fitWidth)
    : fitWidth;
  const minWidth = Math.min(
    usesPropertiesWidth ? MIN_PROPERTIES_PANEL_WIDTH : 440,
    maxWidth,
  );
  const wantedWidth = usesPropertiesWidth
    ? propertiesPanelWidth
    : (preferredWidth ?? Math.min(960, workspaceWidth * 0.6));
  const panelWidth = Math.max(minWidth, Math.min(maxWidth, wantedWidth));
  const resizePanel = usesPropertiesWidth
    ? setPropertiesPanelWidth
    : setPreferredWidth;

  return (
    <SimulationWorkspaceContext value={container}>
      <SimulationPanelWidthContext value={registerPropertiesWidth}>
        <div
          ref={workspaceRef}
          data-simulation-workspace
          data-fullscreen={fullscreen}
          data-motion={showAnimations}
          data-animate={showAnimations && presentation.animate}
          style={
            {
              "--simulation-panel-width":
                workspaceSize === null
                  ? usesPropertiesWidth
                    ? `${propertiesPanelWidth}px`
                    : "min(60%, 960px)"
                  : `${panelWidth}px`,
            } as CSSProperties
          }
          className={css({
            position: "relative",
            display: "flex",
            flex: "[1]",
            minWidth: "[0]",
            minHeight: "[0]",
            overflow: "hidden",
            "&:has([data-bottom-bar]:hover)": { overflow: "visible" },
          })}
        >
          <div
            inert={fullscreen}
            className={css({
              "[data-motion=true] > &": {
                transition:
                  "[margin-right 180ms cubic-bezier(0.16, 1, 0.3, 1)]",
                "@media (prefers-reduced-motion: reduce)": {
                  transition: "[none]",
                },
              },
              "[data-simulation-workspace]:has([data-resizing=true]) > &": {
                transition: "[none]",
              },
              position: "relative",
              display: "flex",
              flex: "[1]",
              minWidth: "[0]",
              minHeight: "[0]",
              overflow: "hidden",
              "&:has(> div > [data-bottom-bar]:hover)": {
                overflow: "visible",
              },
              ":has(> [data-simulation-panel-slot] > [data-simulation-panel]:not([hidden]):not([data-closing=true])) > &":
                {
                  marginRight: "[var(--simulation-panel-width)]",
                },
            })}
          >
            {children}
          </div>
          <div
            ref={setContainer}
            data-simulation-panel-slot
            className={css({
              position: "absolute",
              top: "[0]",
              right: "[0]",
              bottom: "[0]",
              display: "none",
              width: "[var(--simulation-panel-width)]",
              minWidth: "[0]",
              minHeight: "[0]",
              "[data-animate=true] > &": {
                transition: "[width 200ms ease]",
                "&:has([data-resizing=true])": {
                  transition: "[none]",
                },
                "@media (prefers-reduced-motion: reduce)": {
                  transition: "[none]",
                },
              },
              "&:has(> [data-simulation-panel]:not([hidden]))": {
                display: "grid",
              },
              "[data-fullscreen=true] > &": { width: "full" },
            })}
          >
            {!fullscreen && (
              <div
                className={css({
                  display: "none",
                  position: "absolute",
                  top: "[0]",
                  bottom: "[0]",
                  left: "[0]",
                  width: "[0]",
                  ":has(> [data-simulation-panel]:not([hidden])) > &": {
                    display: "block",
                  },
                })}
              >
                <ResizeHandle
                  edge="left"
                  label="Resize simulation panel"
                  size={panelWidth}
                  onResize={resizePanel}
                  minSize={minWidth}
                  maxSize={maxWidth}
                />
              </div>
            )}
          </div>
        </div>
      </SimulationPanelWidthContext>
    </SimulationWorkspaceContext>
  );
};
