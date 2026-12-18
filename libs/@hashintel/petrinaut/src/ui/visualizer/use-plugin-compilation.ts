import { use } from "react";

import { buildNetVisualizerContext } from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { useExecutableDefinition } from "../../react/document/use-executable-definition";
import { LanguageClientContext } from "../../react/lsp/context";

import type {
  PluginVisualizer,
  VisualizerCompilation,
  VisualizerCompileContext,
} from "../plugins/plugin-visualizer";
import type { VisualizedNet } from "./net-state";

/** What a plugin made of a visualizer's code. The program is the plugin's own. */
type Compilation = VisualizerCompilation<unknown>;
type LowerView = VisualizerCompileContext["lowerView"];

/**
 * What plugins made of visualizers, kept by the code and the net it was
 * read against.
 *
 * Reading is a pure function of both, so each pair is read once and its
 * result kept, a failure too. The picture and the code field ask for the
 * same code, and get the same answer.
 *
 * Bounded, and least-recently-used first, as the editor's own lowered
 * visualizers are: editing the code produces an entry per keystroke. Kept
 * per visualizer object and per language client, so one never answers for
 * another.
 */
const CACHE_LIMIT = 24;
const caches = new WeakMap<
  PluginVisualizer,
  WeakMap<object, Map<string, Promise<Compilation>>>
>();

const cacheOf = (visualizer: PluginVisualizer, client: object) => {
  let byClient = caches.get(visualizer);
  if (!byClient) {
    byClient = new WeakMap();
    caches.set(visualizer, byClient);
  }
  let cache = byClient.get(client);
  if (!cache) {
    cache = new Map();
    byClient.set(client, cache);
  }
  return cache;
};

/** A compile that throws, or whose promise rejects, reads as one error. */
const compileSafely = async (
  visualizer: PluginVisualizer,
  code: string,
  context: VisualizerCompileContext,
): Promise<Compilation> => {
  try {
    return await visualizer.compile(code, context);
  } catch (error) {
    return {
      ok: false,
      diagnostics: [
        {
          message: `The plugin could not read this code: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
};

/**
 * What `visualizer` makes of `code`, one of the visualizers of `net`.
 * Suspends while the plugin reads it, so the caller sits under a `Suspense`
 * boundary.
 */
export const usePluginCompilation = (
  visualizer: PluginVisualizer,
  net: VisualizedNet,
  code: string,
): Compilation => {
  const { extensions } = use(SDCPNContext);
  const definition = useExecutableDefinition();
  const { requestVisualizerHir } = use(LanguageClientContext);
  const { places, parameters } = buildNetVisualizerContext(
    definition,
    net,
    extensions,
  );
  const transitions = net.transitions.map((transition) => transition.name);

  const cache = cacheOf(visualizer, requestVisualizerHir);
  const key = `${JSON.stringify({ places, parameters, transitions })}\u0000${code}`;
  const cached = cache.get(key);
  if (cached) {
    // Re-inserting makes this the newest entry, so use decides what survives.
    cache.delete(key);
    cache.set(key, cached);
    return use(cached);
  }

  const lowerView: LowerView = (viewCode, language) =>
    requestVisualizerHir(
      viewCode,
      { surface: "visualizer", subject: "net", places, parameters },
      language,
    );
  const promise = compileSafely(visualizer, code, {
    net: { places, parameters, transitions },
    lowerView,
  });
  cache.set(key, promise);
  if (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) {
      cache.delete(oldest.value);
    }
  }
  return use(promise);
};
