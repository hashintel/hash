import {
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
  type LanguageClient,
  type Petrinaut,
  type ReadableStore,
} from "@hashintel/petrinaut-core";

import { MarkdownErrorTrackerContext } from "../ai-assistant-panel/ai-assistant-contents/shared/load-once";
import { AiAssistantEditorApiContext } from "../ai-assistant-panel/editor-api";

import type { AiAssistantEditorApi } from "../ai-assistant-panel/editor-api";
import type { ExperimentRecord } from "@hashintel/petrinaut/react";
import type { PetrinautNavigationState } from "@hashintel/petrinaut/ui";
import type {
  AddNotificationInput,
  DiagnosticsSnapshot,
  EditRefusal,
  EditResult,
  PetrinautRevealTarget,
  PluginEdits,
  PluginExperiments,
} from "@hashintel/petrinaut/ui/plugin";
import type { ReactNode } from "react";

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
  readonly notify?: (input: AddNotificationInput) => string;
  readonly capture?: AiAssistantEditorApi["errors"]["capture"];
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
    notify = () => "",
    capture = () => {},
  }: TestEditorApiOptions = {},
): AiAssistantEditorApi => {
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
      records,
      optimizationUnavailableReason: createReadableStore<string | null>(null),
      run: runExperiment,
    },
  };
};

/** Provides `api` to chat components rendered outside `AiAssistantPanel`. */
export const TestEditorApi = ({
  api = createTestEditorApi(),
  children,
}: {
  api?: AiAssistantEditorApi;
  children: ReactNode;
}) => (
  <AiAssistantEditorApiContext value={api}>
    {/* As the panel does: Markdown reports to the host's tracker. */}
    <MarkdownErrorTrackerContext value={api.errors}>
      {children}
    </MarkdownErrorTrackerContext>
  </AiAssistantEditorApiContext>
);
