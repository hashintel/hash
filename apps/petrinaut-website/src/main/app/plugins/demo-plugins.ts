/**
 * @layerRoot website.plugins
 * @role The demo site's Petrinaut plugins, and the list the editor receives
 */

import { animatedScenePlugin, menuPlugin } from "@hashintel/petrinaut/ui";

import { commandPalettePlugin } from "./command-palette/plugin";
import { examplesPlugin } from "./examples/plugin";
import { netsPlugin } from "./nets/plugin";
import { sentryFeedbackPlugin } from "./sentry-feedback/plugin";
import { sharePlugin } from "./share/plugin";
import { walkthroughPlugin } from "./walkthrough/plugin";

import type { PetrinautPlugin } from "@hashintel/petrinaut/ui/plugin";

/**
 * The plugins the demo shell passes to `<Petrinaut plugins>`. The menu comes
 * first, so its button opens the top bar, and its items follow the order of
 * the plugins after it: the nets, then the examples. The Animated 3D scene
 * draws the visualizers that name it, as the floor of the Animated Factory
 * Line example does.
 */
export const demoPlugins: readonly PetrinautPlugin[] = [
  menuPlugin,
  netsPlugin,
  examplesPlugin,
  sharePlugin,
  sentryFeedbackPlugin,
  commandPalettePlugin,
  walkthroughPlugin,
  animatedScenePlugin,
];
