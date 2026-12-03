import { motionValue } from "motion";
import {
  use,
  useId,
  useRef,
  useState,
  type AriaAttributes,
  type ReactNode,
} from "react";

import {
  Button,
  Chip,
  Dialog,
  Icon,
  Select,
  Tabs,
  Toggle,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  arcRoutingSettingRanges,
  defaultArcRoutingSettings,
} from "@hashintel/petrinaut-core";

import { useSDCPNState } from "../../../../../react/document/sdcpn-context";
import {
  UserSettingsContext,
  useUserSettingsFields,
} from "../../../../../react/state/user-settings-context";
import { useAssistantChoice } from "../../../../plugins/plugin-assistant";
import { PluginSettingsRows } from "../../../../plugins/plugin-settings-rows";
import { PetrinautSlotsContext } from "../../../../slots-context";
import { FocusControls } from "../../../../worksheet/focus-controls";
import { focusLands } from "../../../../worksheet/focus-flow";
import { FocusRoot, FocusStack } from "../../../../worksheet/focus-stack";
import { useFocusMember } from "../../../../worksheet/use-focus-member";
import { FloatingResizeHandles } from "../../../shared/floating-resize-handles";
import { useFloatingPanel } from "../../shared/use-floating-panel";
import { arcRoutingRows } from "./user-settings-dialog/arc-routing-rows";
import { PluginsSection } from "./user-settings-dialog/plugins-section";
import { SettingSlider } from "./user-settings-dialog/setting-slider";
import { SettingsHeading } from "./user-settings-dialog/settings-heading";
import { SettingsPanel } from "./user-settings-dialog/settings-panel";

import type { PetrinautSettingsSection } from "../../../../../react/navigation/navigation";
import type { IconName } from "@hashintel/ds-components";

const settingsDialogStyles = {
  position: "fixed",
  userSelect: "none",
  "&": {
    padding: "0",
    overflow: "visible",
    border: "[1px solid {colors.neutral.s50}]",
  },
  '[data-overlay-stack-root]:has(&) > [data-part="backdrop"]': {
    background: "[transparent]",
  },
} as const;
const settingsDialogStyle = css(settingsDialogStyles);

const sections = [
  {
    id: "general",
    label: "General",
    icon: "sliders",
    description: "Make Petrinaut feel right for you.",
  },
  {
    id: "viewport",
    label: "Viewport",
    icon: "grid",
    description: "Choose how your net looks and responds.",
  },
  {
    id: "plugins",
    label: "Plugins",
    icon: "puzzlePiece",
    description:
      "Switch this editor's plugins on or off, and see what each adds.",
  },
  {
    id: "labs",
    label: "Labs",
    icon: "flask",
    description: "Try features that are still taking shape.",
  },
] as const satisfies readonly {
  id: PetrinautSettingsSection;
  label: string;
  icon: IconName;
  description: string;
}[];

const layoutStyle = css({
  position: "relative",
  _before: {
    content: '""',
    position: "absolute",
    top: "0",
    insetInline: "0",
    height: "3",
    cursor: "grab",
    touchAction: "none",
  },
  height: "full",
  overflow: "hidden",
  borderRadius: "[inherit]",
  minHeight: "0",
});

const tabsStyle = css({
  display: "flex",
  height: "full",
  minHeight: "0",
});

const sidebarStyle = css({
  "&&": {
    flexShrink: "0",
    width: "[160px]",
    background: "neutral.s10",
    borderRight: "[1px solid {colors.neutral.s40}]",
    "@media (max-width: 600px)": { width: "[124px]" },
  },
  "&& > [data-scope='tabs'][data-part='list']": {
    padding: "3",
    "@media (max-width: 600px)": { padding: "2" },
  },
  "& [data-scope='tabs'][data-part='indicator']": { display: "none" },
});

const tabStyle = css({
  "&&": {
    gap: "2.5",
    paddingX: "3",
    paddingY: "2",
    borderRadius: "lg",
    fontSize: "sm",
    color: "neutral.fg.body",
    transition:
      "[background-color 140ms ease, color 140ms ease, box-shadow 140ms ease]",
    "@media (max-width: 600px)": { paddingX: "2", gap: "2", fontSize: "xs" },
    "@media (prefers-reduced-motion: reduce)": { transition: "[none]" },
  },
  "&&:hover:not([data-disabled]):not([data-selected])": {
    background: "neutral.s20",
    color: "neutral.fg.heading",
  },
  "&&[data-selected]": {
    background: "neutral.s00",
    color: "neutral.fg.heading",
    boxShadow:
      "[0 1px 3px rgba(0, 0, 0, 0.06), 0 0 0 1px {colors.neutral.s40}]",
  },
  "&&:focus-visible": {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[2px]",
  },
});

const descriptionStyle = css({
  fontSize: "xs",
  color: "neutral.fg.body",
  lineHeight: "[1.6]",
});
const groupStyle = css({
  border: "[1px solid {colors.neutral.s40}]",
  borderRadius: "2xl",
  overflow: "hidden",
  marginTop: "3",
});
const groupTitleStyle = css({
  paddingX: "3",
  paddingY: "1.5",
  background: "neutral.s10",
  borderBottom: "[1px solid {colors.neutral.s40}]",
  fontSize: "xs",
  fontWeight: "medium",
  color: "neutral.fg.subtle",
});
const rowStyle = css({
  display: "grid",
  gridTemplateColumns: "[minmax(0, 1fr) auto]",
  alignItems: "center",
  gap: "4",
  paddingX: "3",
  paddingY: "2.5",
  "& + &": { borderTop: "[1px solid {colors.neutral.s30}]" },
  "@media (max-width: 600px)": {
    padding: "3",
    gap: "2",
    "&[data-wide-control]": { gridTemplateColumns: "[minmax(0, 1fr)]" },
  },
});
const labelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.fg.heading",
  marginBottom: "0.5",
  lineHeight: "[1.4]",
});

const SettingsGroup = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <section className={groupStyle} aria-label={title}>
    <h3 className={groupTitleStyle}>{title}</h3>
    {children}
  </section>
);

const experimentalChipStyle = css({ display: "flex", flexShrink: "0" });

const SettingRow = ({
  label,
  description,
  experimental,
  wideControl,
  children,
}: {
  label: string;
  description: string;
  experimental?: boolean;
  wideControl?: boolean;
  children: (aria: AriaAttributes) => ReactNode;
}) => {
  const id = useId();
  const elementRef = useRef<HTMLDivElement>(null);
  const member = useFocusMember(() =>
    focusLands(
      elementRef.current?.querySelector<HTMLElement>(
        "input:not(:disabled), button:not(:disabled)",
      ),
    ),
  );
  return (
    <div
      ref={(element) => {
        elementRef.current = element;
        member.attach(element);
      }}
      className={rowStyle}
      data-wide-control={wideControl || undefined}
      onKeyDownCapture={(event) => {
        const target = event.target;
        if (
          event.defaultPrevented ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !(target instanceof HTMLElement) ||
          !event.currentTarget.contains(target) ||
          target.getAttribute("aria-expanded") === "true"
        ) {
          return;
        }
        const direction =
          event.key === "ArrowUp"
            ? "up"
            : event.key === "ArrowDown"
              ? "down"
              : event.key === "ArrowLeft"
                ? "left"
                : event.key === "ArrowRight"
                  ? "right"
                  : null;
        // A slider keeps the horizontal arrows, which move its thumb.
        const movesThumb =
          target instanceof HTMLInputElement &&
          target.type === "range" &&
          (direction === "left" || direction === "right");
        if (direction && !movesThumb) {
          event.preventDefault();
          event.stopPropagation();
          member.moveFrom(direction);
        }
      }}
    >
      <div>
        <div className={labelStyle}>
          <span id={`${id}-label`}>{label}</span>
          {experimental && (
            <div id={`${id}-experimental`} className={experimentalChipStyle}>
              <Chip size="xs" color="orange" variant="outline" shape="round">
                Experimental
              </Chip>
            </div>
          )}
        </div>
        <p id={`${id}-description`} className={descriptionStyle}>
          {description}
        </p>
      </div>
      {children({
        "aria-labelledby": `${id}-label`,
        "aria-describedby": experimental
          ? `${id}-experimental ${id}-description`
          : `${id}-description`,
      })}
    </div>
  );
};

const SettingToggle = ({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) => (
  <SettingRow label={label} description={description}>
    {(aria) => <Toggle {...aria} value={value} onChange={onChange} size="sm" />}
  </SettingRow>
);

/**
 * How the arcs of a node share its outline: a slider for each routing value,
 * and a way back to the values the editor starts with.
 */
const ArcRoutingGroup = () => {
  const { arcRouting, setArcRouting } = useUserSettingsFields(
    "arcRouting",
    "setArcRouting",
  );
  const atDefaults = arcRoutingRows.every(
    ({ key }) => arcRouting[key] === defaultArcRoutingSettings[key],
  );

  return (
    <SettingsGroup title="Arc routing">
      {arcRoutingRows.map(({ key, label, description, format }) => (
        <SettingRow key={key} label={label} description={description}>
          {(aria) => (
            <SettingSlider
              {...aria}
              {...arcRoutingSettingRanges[key]}
              value={arcRouting[key]}
              format={format}
              // A new object each time: the canvas routes the arcs again
              // when the settings object is another one.
              onChange={(value) =>
                setArcRouting({ ...arcRouting, [key]: value })
              }
            />
          )}
        </SettingRow>
      ))}
      <SettingRow
        label="Defaults"
        description="Put every arc routing value back to what it started as."
      >
        {({ "aria-describedby": describedBy }) => (
          <Button
            aria-describedby={describedBy}
            size="xs"
            variant="subtle"
            tone="neutral"
            disabled={atDefaults}
            onClick={() => setArcRouting(defaultArcRoutingSettings)}
          >
            Restore
          </Button>
        )}
      </SettingRow>
    </SettingsGroup>
  );
};

const pluginRowComponents = { Group: SettingsGroup, Row: SettingRow };

const selectStyle = css({ width: "[156px]", maxWidth: "[100%]" });

/** Which plugin's assistant the editor shows, once several provide one. */
const AssistantGroup = () => {
  const { assistants, shownId, choose } = useAssistantChoice();

  return assistants.length > 1 && shownId !== undefined ? (
    <SettingsGroup title="AI assistant">
      <SettingRow
        label="Assistant"
        description="Choose which assistant answers in the AI assistant panel."
        wideControl
      >
        {(aria) => (
          <Select
            {...aria}
            size="sm"
            className={selectStyle}
            required
            value={shownId}
            onChange={choose}
            items={assistants.map(({ id, name }) => ({
              value: id,
              text: name,
            }))}
          />
        )}
      </SettingRow>
    </SettingsGroup>
  ) : null;
};

const SettingsTabs = () => {
  const elementRef = useRef<HTMLDivElement>(null);
  const member = useFocusMember(() =>
    focusLands(
      elementRef.current?.querySelector<HTMLElement>('[aria-selected="true"]'),
    ),
  );

  return (
    <Tabs.TabList
      tabsRef={(element) => {
        elementRef.current = element;
        member.attach(element);
      }}
      aria-label="Settings sections"
      className={sidebarStyle}
      onKeyDown={(event) => {
        if (
          !event.defaultPrevented &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          (event.key === "ArrowRight" || event.key === "ArrowLeft")
        ) {
          event.preventDefault();
          event.stopPropagation();
          member.moveFrom(event.key === "ArrowRight" ? "right" : "left");
        }
      }}
      items={sections.map((item) => ({
        id: item.id,
        className: tabStyle,
        children: (
          <>
            <Icon name={item.icon} size="sm" />
            {item.label}
          </>
        ),
      }))}
    />
  );
};

/**
 * What the host adds to the Labs section. The slot is read here, where it
 * shows: a host may pass a new node on every render, and nothing else should
 * render for it.
 */
const HostLabsSettings = () => {
  const { settingsLabs } = use(PetrinautSlotsContext);

  return settingsLabs === undefined || settingsLabs === null ? null : (
    <FocusControls>{settingsLabs}</FocusControls>
  );
};

const dialogHeaderStyle = css({
  position: "absolute",
  top: "3",
  right: "3",
  "&": {
    padding: "0",
    border: "[0]",
    background: "[transparent]",
  },
  zIndex: "[1]",
  "& button": { margin: "0" },
});

const dialogBodyStyle = css({
  "&": {
    overflow: "visible",
    border: "[0]",
    borderRadius: "[inherit]",
  },
});

export const UserSettingsDialog = ({
  section,
  onSectionChange,
  onClose,
}: {
  section: PetrinautSettingsSection;
  onSectionChange: (section: PetrinautSettingsSection) => void;
  onClose: () => void;
}) => {
  const settings = use(UserSettingsContext);
  const extensions = useSDCPNState((document) => document.extensions);
  const item =
    sections.find((candidate) => candidate.id === section) ?? sections[0];
  const headingRef = useRef<HTMLElement>(null);
  const [width] = useState(() => motionValue(760));
  const { bindPanel, handleProps, getResizeHandleProps, box } =
    useFloatingPanel<HTMLDivElement>({
      width,
      initialHeight: 480,
      initialPosition: "center",
      limits: { minWidth: 520, maxWidth: Infinity, gap: 20 },
    });

  return (
    <Dialog
      ref={bindPanel()}
      style={box}
      size="lg"
      aria-label="User settings"
      className={settingsDialogStyle}
      onClose={onClose}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <Dialog.Header className={dialogHeaderStyle} />
      <Dialog.Body withPadding={false} className={dialogBodyStyle}>
        <FloatingResizeHandles
          label="User settings"
          getHandleProps={getResizeHandleProps}
        />
        <div
          role="presentation"
          className={layoutStyle}
          {...handleProps}
          onKeyDown={undefined}
          onPointerDown={(event) => {
            if (
              event.button !== 0 ||
              !headingRef.current ||
              event.clientY >
                headingRef.current.getBoundingClientRect().bottom ||
              (event.target instanceof Element &&
                event.target.closest(
                  "button, input, select, textarea, a, [role='tab'], [role='combobox']",
                ))
            )
              return;
            handleProps.onPointerDown(event);
          }}
        >
          <FocusRoot>
            <FocusStack axis="horizontal" contain>
              <Tabs
                value={section}
                onChange={onSectionChange}
                orientation="vertical"
                variant="pill"
                size="sm"
                className={tabsStyle}
              >
                <SettingsTabs />
                <SettingsPanel
                  section={section}
                  headingRef={headingRef}
                  animated={settings.showAnimations}
                  heading={
                    <SettingsHeading
                      section={item}
                      animated={settings.showAnimations}
                    />
                  }
                >
                  <FocusStack key={section} axis="vertical">
                    {item.id === "general" && (
                      <>
                        <SettingsGroup title="Interface">
                          <SettingToggle
                            label="Animations"
                            description="Animate panel transitions and interface interactions."
                            value={settings.showAnimations}
                            onChange={settings.setShowAnimations}
                          />
                        </SettingsGroup>
                        <AssistantGroup />
                        <PluginSettingsRows
                          section="general"
                          components={pluginRowComponents}
                        />
                      </>
                    )}
                    {item.id === "viewport" && (
                      <>
                        <SettingsGroup title="Appearance">
                          <SettingToggle
                            label="Minimap"
                            description="Show an overview of your net in the top-right corner."
                            value={settings.showMinimap}
                            onChange={settings.setShowMinimap}
                          />
                          <SettingToggle
                            label="Compact nodes"
                            description="Use smaller nodes to fit more of your net on screen."
                            value={settings.compactNodes}
                            onChange={settings.setCompactNodes}
                          />
                        </SettingsGroup>
                        <SettingsGroup title="Interaction">
                          <SettingToggle
                            label="Highlight on hover"
                            description="Highlight a node's neighborhood when the pointer rests on it."
                            value={settings.highlightOnHover}
                            onChange={settings.setHighlightOnHover}
                          />
                          <SettingToggle
                            label="Snap to grid"
                            description="Align nodes to the grid when placing or dragging them."
                            value={settings.snapToGrid}
                            onChange={settings.setSnapToGrid}
                          />
                          <SettingToggle
                            label="Partial selection"
                            description="Select nodes that are only partly inside the selection box."
                            value={settings.partialSelection}
                            onChange={settings.setPartialSelection}
                          />
                        </SettingsGroup>
                        <PluginSettingsRows
                          section="viewport"
                          components={pluginRowComponents}
                        />
                      </>
                    )}
                    {item.id === "plugins" && <PluginsSection />}
                    {item.id === "labs" && (
                      <>
                        {extensions.components && (
                          <SettingsGroup title="Modeling">
                            <SettingToggle
                              label="Net Components"
                              description="Build hierarchical nets from components and their instances."
                              value={settings.enableNetComponents}
                              onChange={settings.setEnableNetComponents}
                            />
                          </SettingsGroup>
                        )}
                        <ArcRoutingGroup />
                        <SettingsGroup title="Developer tools">
                          <SettingToggle
                            label="Compilation output"
                            description="Add a Compilation tab to inspect generated code and GPU compatibility."
                            value={settings.showCompilationOutput}
                            onChange={settings.setShowCompilationOutput}
                          />
                        </SettingsGroup>
                        <PluginSettingsRows
                          section="labs"
                          components={pluginRowComponents}
                        />
                        <HostLabsSettings />
                      </>
                    )}
                  </FocusStack>
                </SettingsPanel>
              </Tabs>
            </FocusStack>
          </FocusRoot>
        </div>
      </Dialog.Body>
    </Dialog>
  );
};
