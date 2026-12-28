import {
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
  type LanguageClient,
  type Petrinaut,
  type ReadableStore,
} from "@hashintel/petrinaut-core";

import { MarkdownErrorTrackerContext } from "../chat/markdown/load-once";
import { EditorApiContext } from "../editor-api";

import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type { ExperimentRecord } from "@hashintel/petrinaut/react";
import type { PetrinautNavigationState } from "@hashintel/petrinaut/ui";
import type {
  AddNotificationInput,
  DiagnosticsSnapshot,
  EditRefusal,
  EditResult,
  MetricViewSettings,
  PetrinautRevealTarget,
  PluginEdits,
  PluginExperiments,
  PluginOpenWindow,
  PluginWindows,
  WindowRefusal,
} from "@hashintel/petrinaut/ui/plugin";
import type { ReactNode } from "react";

type OpenWindowsStore = ReturnType<
  typeof createReadableStore<readonly PluginOpenWindow[]>
>;

interface TestEditorApiOptions {
  /** The title store's first value. */
  readonly title?: string;
  /** The editor's title setter; omitted, `setTitle` is refused. */
  readonly setTitle?: (title: string) => void;
  /** Read when an edit is called: a refusal refuses every edit. */
  readonly refusal?: () => EditRefusal | null;
  readonly requestDiagnostics?: LanguageClient["requestDiagnostics"];
  readonly reveal?: (target: PetrinautRevealTarget) => void;
  readonly runExperiment?: PluginExperiments["run"];
  /** The experiment records; a store lets a test change them. */
  readonly records?: ReadableStore<readonly ExperimentRecord[]>;
  /** The open windows; a store lets a test open and close them as the user does. */
  readonly openWindows?: OpenWindowsStore;
  readonly notify?: (input: AddNotificationInput) => string;
  readonly capture?: BrunchEditorApi["errors"]["capture"];
}

/** The editor at rest: Edit mode on the canvas, nothing selected. */
const restingNavigation: PetrinautNavigationState = {
  mode: "edit",
  editView: "canvas",
  simulateView: "experiments",
  simulateResource: null,
  scenarioId: undefined,
  componentId: null,
  selection: [],
  expandedSubView: null,
  overlay: null,
};

const noDiagnostics: LanguageClient["requestDiagnostics"] = () =>
  Promise.resolve({ byUri: new Map(), total: 0, errorCount: 0 });

/** A core instance over an empty net, for a test's `api`. */
const createEmptyTestInstance = (id?: string): Petrinaut =>
  createPetrinaut({
    document: createJsonDocHandle({
      id,
      initial: {
        places: [],
        transitions: [],
        types: [],
        parameters: [],
        differentialEquations: [],
      },
    }),
  });

const maxOpenWindows = 6;

const defaultMetricView: MetricViewSettings = {
  aggregateRuns: false,
  runAggregation: "mean",
  distributionView: "heatmap",
  aggregateTime: false,
  timeTrace: "value",
  timeAggregation: "mean",
};

const refusedWindow = (kind: Exclude<WindowRefusal["kind"], "invalid">) => ({
  applied: false as const,
  reason: { kind },
});

/** Windows held in `list`, refused under the editor's own conditions. */
const createTestWindows = (
  records: ReadableStore<readonly ExperimentRecord[]>,
  list: OpenWindowsStore,
): PluginWindows => {
  const requested = (
    kind: PluginOpenWindow["kind"],
    params: PluginOpenWindow["params"],
  ) =>
    ("metricId" in params
      ? {
          key: `experiment-card:${params.experimentId}:${params.metricId}`,
          kind,
          params: { ...params, view: { ...defaultMetricView, ...params.view } },
          mine: true,
        }
      : {
          key: `experiment:${params.experimentId}`,
          kind,
          params,
          mine: true,
        }) as PluginOpenWindow;
  const own = (key: string) => {
    const window = list.get().find((open) => open.key === key);
    if (window === undefined) return refusedWindow("not-open");
    return window.mine
      ? { applied: true as const, value: window }
      : refusedWindow("not-yours");
  };

  return {
    list,
    open: ((
      kind: PluginOpenWindow["kind"],
      params: PluginOpenWindow["params"],
    ) => {
      const record = records.get().find(({ id }) => id === params.experimentId);
      if (record === undefined) return refusedWindow("no-such-experiment");
      if (
        "metricId" in params &&
        !record.metricSpecs.some(({ id }) => id === params.metricId)
      ) {
        return refusedWindow("no-such-metric");
      }
      const window = requested(kind, params);
      const windows = list.get();
      const alreadyOpen = windows.find(({ key }) => key === window.key);
      if (
        alreadyOpen === undefined &&
        windows.filter(({ mine }) => mine).length >= maxOpenWindows
      ) {
        return refusedWindow("too-many-windows");
      }
      const opened = alreadyOpen ?? window;
      list.set([...windows.filter(({ key }) => key !== window.key), opened]);
      return { applied: true, value: opened };
    }) as PluginWindows["open"],
    update: (key, { view }) => {
      const window = own(key);
      if (!window.applied) return window;
      const { value } = window;
      if (value.kind !== "petrinaut.experiment-card") {
        return refusedWindow("no-view");
      }
      const changed = {
        ...value,
        params: { ...value.params, view: { ...value.params.view, ...view } },
      };
      list.set(list.get().map((open) => (open.key === key ? changed : open)));
      return { applied: true, value: undefined };
    },
    close: (key) => {
      const window = own(key);
      if (!window.applied) return window;
      list.set(list.get().filter((open) => open.key !== key));
      return { applied: true, value: undefined };
    },
  };
};

/**
 * A plugin `api` for renderer tests of Brunch's chat, over a core instance:
 * edits run its mutations and commands behind `refusal`, as the editor's
 * plugin access does, and every other member is a stand-in the options
 * replace. Tests of the wiring render the real editor instead.
 */
export const createTestEditorApi = (
  instance: Petrinaut = createEmptyTestInstance(),
  {
    title = "Untitled",
    setTitle,
    refusal = () => null,
    requestDiagnostics = noDiagnostics,
    reveal = () => {},
    runExperiment = () => Promise.reject(new Error("Experiments unavailable")),
    records = createReadableStore<readonly ExperimentRecord[]>([]),
    openWindows = createReadableStore<readonly PluginOpenWindow[]>([]),
    notify = () => "",
    capture = () => {},
  }: TestEditorApiOptions = {},
): BrunchEditorApi => {
  const titleStore = createReadableStore(title);
  const refused = (apply: () => void): EditResult => {
    const reason = refusal();
    if (reason !== null) {
      return { applied: false, reason };
    }
    apply();

    return { applied: true, value: undefined };
  };
  const mutations = Object.fromEntries(
    Object.entries(instance.mutations).map(
      ([name, mutate]: [string, (input: never) => void]) => [
        name,
        (input: never) => refused(() => mutate(input)),
      ],
    ),
  );

  return {
    errors: { capture },
    notifications: { add: notify },
    document: {
      id: instance.handle.id,
      handle: instance.handle,
      net: instance.definition,
      imports: instance.imports,
      title: titleStore,
      extensions: instance.extensions,
      diagnostics: createReadableStore<DiagnosticsSnapshot>({
        byUri: new Map(),
        total: 0,
        errorCount: 0,
      }),
      diagnose: async () => {
        const net = instance.definition.get();

        return { ...(await requestDiagnostics(net, instance.extensions)), net };
      },
      edit: {
        ...mutations,
        applyAutoLayout: async () => {
          const reason = refusal();

          return reason === null
            ? {
                applied: true,
                value: await instance.commands.applyAutoLayout(),
              }
            : { applied: false, reason };
        },
      } as PluginEdits,
      setTitle: (nextTitle) =>
        setTitle === undefined
          ? { applied: false, reason: { kind: "no-title-setter" } }
          : refused(() => {
              setTitle(nextTitle);
              titleStore.set(nextTitle);
            }),
    },
    editor: {
      navigation: createReadableStore(restingNavigation),
      navigate: () => {},
      reveal,
    },
    experiments: {
      records,
      optimizationUnavailableReason: createReadableStore<string | null>(null),
      run: runExperiment,
    },
    windows: createTestWindows(records, openWindows),
  };
};

/** Provides `api` to chat components rendered outside `BrunchPanel`. */
export const TestEditorApi = ({
  api = createTestEditorApi(),
  children,
}: {
  api?: BrunchEditorApi;
  children: ReactNode;
}) => (
  <EditorApiContext value={api}>
    {/* As the panel does: Markdown reports to the host's tracker. */}
    <MarkdownErrorTrackerContext value={api.errors}>
      {children}
    </MarkdownErrorTrackerContext>
  </EditorApiContext>
);
