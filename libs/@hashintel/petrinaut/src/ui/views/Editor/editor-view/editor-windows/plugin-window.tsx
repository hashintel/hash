import { use, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { ExperimentsContext } from "../../../../../react/experiments/context";
import { ownEntry } from "../../../../plugins/own-entry";
import { PluginBoundary } from "../../../../plugins/plugin-boundary";
import {
  type PluginWindowKind,
  pluginWindowSpec,
} from "../../../../plugins/plugin-windows";
import { useRunningPlugin } from "../../../../plugins/running-plugins";
import { experimentIdsIn } from "../../../../plugins/window-params";
import { WindowBar, WindowFrame, WindowGone } from "../../shared/window-frame";

import type { OpenWindowOf } from "../../../../../react/state/open-windows";

const bodyStyle = css({
  flex: "[1]",
  minHeight: "[0]",
  overflow: "auto",
});

const failedStyle = css({
  padding: "4",
  textStyle: "sm",
  color: "neutral.s100",
});

/** Calls the plugin's `render` below its boundary, so what it throws is caught there. */
const PluginWindowContent = ({
  render,
  params,
}: PluginWindowKind<never> & { params: unknown }) => render(params as never);

/**
 * A window of a kind that a plugin declares. The frame, the title and Close
 * are the editor's, and stand outside the plugin's boundary: a window whose
 * content fails says so and can still be closed. The line under the title
 * names the experiments the window is about, and the plugin.
 *
 * It closes when one of those experiments is removed, as the editor's own
 * windows do, so the content never draws one that is gone. It draws nothing
 * while the plugin has nothing published, which lasts until its host mounts,
 * or until `StoppedPluginWindows` closes the window.
 */
export const PluginWindow = ({
  window,
}: {
  window: OpenWindowOf<"plugin">;
}) => {
  const { openedBy, name, params } = window;
  const { experiments } = use(ExperimentsContext);
  // Opening the window again makes a new entry of the same key. Its frame may
  // be there still, on its way back, and the content has to start anew.
  const [opened, setOpened] = useState({ window, times: 1 });
  if (opened.window !== window) {
    setOpened({ window, times: opened.times + 1 });
  }
  const running = useRunningPlugin(openedBy);
  if (running === undefined) {
    return null;
  }
  const { manifest, instanceKey, contributions } = running;
  const spec = pluginWindowSpec(manifest.windowKinds, window);
  const kind = ownEntry(contributions.windowKinds, name);

  // Another version of the plugin runs in its place, without the kind or with
  // other parameters for it.
  if (spec === undefined || kind === undefined) {
    return <WindowGone />;
  }
  const experimentNames = experimentIdsIn(spec.params, params).map(
    (experimentId) => experiments.find(({ id }) => id === experimentId)?.name,
  );

  return experimentNames.includes(undefined) ? (
    <WindowGone />
  ) : (
    <WindowFrame
      label={
        experimentNames.length === 0
          ? spec.title
          : `${spec.title} of ${experimentNames.join(", ")}`
      }
      size={spec.size}
      minSize={spec.minSize}
    >
      <WindowBar
        title={spec.title}
        subtitle={[...experimentNames, manifest.name].join(" · ")}
      />
      <div className={bodyStyle}>
        <PluginBoundary
          key={`${instanceKey}:${opened.times}`}
          pluginId={manifest.id}
          place="window"
          contributionId={name}
          fallback={
            <p role="alert" className={failedStyle}>
              {`${manifest.name} could not show this window.`}
            </p>
          }
        >
          <PluginWindowContent render={kind.render} params={params} />
        </PluginBoundary>
      </div>
    </WindowFrame>
  );
};
