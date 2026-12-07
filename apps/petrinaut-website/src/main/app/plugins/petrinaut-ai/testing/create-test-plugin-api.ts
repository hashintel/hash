import {
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
  type LanguageClient,
  type Petrinaut,
} from "@hashintel/petrinaut-core";

import type { PetrinautNavigationState } from "@hashintel/petrinaut/ui";
import type {
  AccessApi,
  AddNotificationInput,
  DiagnosticsSnapshot,
  EditRefusal,
  EditResult,
  PetrinautRevealTarget,
  PluginEdits,
  PluginExperiments,
} from "@hashintel/petrinaut/ui/plugin";

/** A record as `api.experiments.records` holds it. */
export type ExperimentRecord = ReturnType<
  PluginExperiments["records"]["get"]
>[number];

interface TestPluginApiOptions {
  /** The title store's first value. */
  readonly title?: string;
  /** The editor's title setter; omitted, `setTitle` is refused. */
  readonly setTitle?: (title: string) => void;
  /** Read when an edit is called: a refusal refuses every edit. */
  readonly refusal?: () => EditRefusal | null;
  readonly requestDiagnostics?: LanguageClient["requestDiagnostics"];
  readonly reveal?: (target: PetrinautRevealTarget) => void;
  readonly runExperiment?: PluginExperiments["run"];
  readonly records?: readonly ExperimentRecord[];
  readonly notify?: (input: AddNotificationInput) => string;
  readonly capture?: AccessApi["errors"]["capture"];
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
export const createEmptyTestInstance = (id?: string): Petrinaut =>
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

/**
 * A plugin `api` for tests, over a core instance: edits run its mutations and
 * commands, the net is its definition, and every other member is a harmless
 * stand-in the options replace.
 */
export const createTestPluginApi = (
  instance: Petrinaut,
  {
    title = "Untitled",
    setTitle,
    refusal = () => null,
    requestDiagnostics = noDiagnostics,
    reveal = () => {},
    runExperiment = () => Promise.reject(new Error("Experiments unavailable")),
    records = [],
    notify = () => "",
    capture = () => {},
  }: TestPluginApiOptions = {},
): AccessApi<{ document: "write"; experiments: "write"; editor: "write" }> => {
  const titleStore = createReadableStore(title);
  const refused = (apply: () => void): EditResult => {
    const reason = refusal();
    if (reason !== null) {
      return { applied: false, reason };
    }
    apply();

    return { applied: true, value: undefined };
  };
  const editsOf = ({
    mutations,
    commands,
  }: Pick<Petrinaut, "mutations" | "commands">): PluginEdits =>
    ({
      ...Object.fromEntries(
        Object.entries(mutations).map(
          ([name, mutate]: [string, (input: never) => void]) => [
            name,
            (input: never) => refused(() => mutate(input)),
          ],
        ),
      ),
      applyAutoLayout: async () => {
        const reason = refusal();

        return reason === null
          ? { applied: true, value: await commands.applyAutoLayout() }
          : { applied: false, reason };
      },
    }) as PluginEdits;
  const pluginId = "test-plugin";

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
      edit: editsOf(
        instance.attributedTo({ author: { kind: "plugin", pluginId } }),
      ),
      editAs: ({ assistant, group }) =>
        editsOf(
          instance.attributedTo({
            author:
              assistant === undefined
                ? { kind: "plugin", pluginId }
                : { kind: "assistant", pluginId, ...assistant },
            ...(group !== undefined && { group }),
          }),
        ),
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
      records: createReadableStore(records),
      optimizationUnavailableReason: createReadableStore<string | null>(null),
      run: runExperiment,
    },
  };
};
