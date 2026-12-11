/**
 * @layerRoot website.local-storage-demo
 * @role Editable demo shell: nets in local storage, one live document handle
 */

import { useMemo, useState } from "react";

import {
  BrunchAssistantContext,
  brunchPlugin,
  useBrunchAssistant,
} from "@hashintel/brunch-agent/ui";
import { CommandRegistryProvider } from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";

import { useSharedSearchNavigation } from "../../../examples/use-shared-search-navigation";
import { StatusPage } from "../../../shared/status-page";
import { demoPlugins } from "../plugins/demo-plugins";
import { petrinautAiPlugin } from "../plugins/petrinaut-ai/plugin";
import { AssistantLabsSettings } from "./assistant-labs-settings";
import { readAssistantSelection } from "./assistant-selection";
import { getOrCreateBrunchActorKey } from "./brunch-actor-key";
import { resolveBrunchPreviewConfig } from "./brunch-preview-config";
import { useActiveHandle } from "./documents/use-active-handle";
import { useDocumentController } from "./documents/use-document-controller";
import { useInterviewBudgetPreference } from "./interview-budget-preference";
import { UnsavedChangeNotice } from "./unsaved-change-notice";
import { useRealtimePreference, useVoicePreference } from "./voice-preference";
import { useWordsPreference } from "./words-preference";

import type { SharedExampleSearch } from "../../../examples/example-search";
import type { MinimalNetMetadata, SDCPN } from "@hashintel/petrinaut-core";

/** Demo suggestions belong to this website, not every Brunch host. */
const brunchStarterChips = [
  {
    id: "supply-chain",
    label: "Supply chain",
    prompt:
      "Build a supply-chain SDCPN — orders flowing through warehouses, in-transit, and delivered states. Interview me first for more details.",
  },
  {
    id: "epidemic",
    label: "Epidemic",
    prompt:
      "Build an SIR-style epidemic model with susceptible, infected, and recovered places. Interview me first for more details.",
  },
  {
    id: "surprise-me",
    label: "Surprise me",
    prompt:
      "Pick an interesting domain and build a small but complete SDCPN end-to-end — use all available features (including place visualizers).",
  },
];

/** Where Brunch's chat is mounted, resolved once per page load. */
const brunchPreviewConfig = resolveBrunchPreviewConfig(
  import.meta.env.VITE_BRUNCH_CHAT_ENDPOINT,
);

/** This browser's Brunch actor key, kept in local storage. */
const brunchActorKey = getOrCreateBrunchActorKey();

/**
 * The editor's plugins, with Petrinaut AI and, once configured, Brunch.
 * Petrinaut shows the first assistant until the user chooses one, so the
 * saved or default selection goes first.
 */
const editorPlugins = (brunchFirst: boolean) => {
  if (!brunchPreviewConfig.isBrunchConfigured) {
    return [...demoPlugins, petrinautAiPlugin];
  }
  return brunchFirst
    ? [...demoPlugins, brunchPlugin, petrinautAiPlugin]
    : [...demoPlugins, petrinautAiPlugin, brunchPlugin];
};

/**
 * Local-storage demo shell for Petrinaut.
 *
 * Local storage is the persistence layer for saved nets, while the active
 * Petrinaut document handle owns the currently open net's live editable state.
 * Switching files replaces the active handle instead of keeping handles alive
 * for background nets.
 */
export const LocalStorageDemoApp = ({
  netId,
  onOpenNet,
  onSearchChange,
  search,
}: {
  /** The open net, named by the URL. */
  netId: string;
  /** Opens another net, by passing it back as `netId`. */
  onOpenNet: (netId: string) => void;
  onSearchChange: (
    search: SharedExampleSearch,
    history: "push" | "replace",
  ) => void;
  search: SharedExampleSearch;
}) => {
  const {
    enabled: voiceEnabled,
    ready: voicePreferenceReady,
    setEnabled: setVoiceEnabled,
  } = useVoicePreference();
  const {
    enabled: realtimeEnabled,
    ready: realtimePreferenceReady,
    setEnabled: setRealtimeEnabled,
  } = useRealtimePreference();
  const {
    level: interviewBudgetLevel,
    setLevel: setInterviewBudgetLevel,
    enabled: interviewBudgetEnabled,
    setEnabled: setInterviewBudgetEnabled,
    ready: interviewBudgetPreferenceReady,
  } = useInterviewBudgetPreference();
  const {
    enabled: wordsEnabled,
    ready: wordsPreferenceReady,
    setEnabled: setWordsEnabled,
  } = useWordsPreference();
  const [brunchFirst] = useState(() => readAssistantSelection() === "brunch");
  const plugins = editorPlugins(brunchFirst);
  // Brunch's panel content marks the document it shows Brunch on while the
  // editor mounts it.
  const [brunchShownOn, setBrunchShownOn] = useState<string | null>(null);
  const showBrunch = (documentId: string) => {
    setBrunchShownOn(documentId);
    return () =>
      setBrunchShownOn((shownOn) => (shownOn === documentId ? null : shownOn));
  };
  /**
   * History is left to the library's default on purpose. That default already
   * replaces rather than pushes while an intent continues, so a drag-select
   * records one entry instead of one per intermediate selection, and a discrete
   * click is the only thing that pushes. Making selections replace as well
   * removed every entry this page can produce, which left the first Back press
   * leaving the site instead of retracing the net.
   */
  const navigation = useSharedSearchNavigation(search, onSearchChange, {
    // The location belongs to the open net. Petrinaut resets its own location
    // per document, but not a controlled one, so the host resets this one.
    resetKey: netId,
  });
  const { controller } = useDocumentController({
    documentId: netId,
    onOpenDocument: onOpenNet,
  });
  const { repository } = controller;
  const currentDocument = repository.current;
  const currentNetId = currentDocument?.documentId ?? null;

  const { activeHandle, unsavedChangeMessage } = useActiveHandle(repository);
  // Brunch connects only while the editor shows it on the open net's handle.
  // Brunch reports `api.document.id`, which the editor takes from that
  // handle's `id`; were the two to differ, Brunch would never connect.
  const brunchShown = activeHandle?.handle.id === brunchShownOn;

  const existingNets: MinimalNetMetadata[] = repository.records
    .map((document) => ({
      netId: document.documentId,
      title: document.title,
      lastUpdated: document.lastUpdated ?? new Date(0).toISOString(),
    }))
    .toSorted(
      (left, right) =>
        new Date(right.lastUpdated).getTime() -
        new Date(left.lastUpdated).getTime(),
    );

  const [createRefusal, setCreateRefusal] = useState<string | null>(null);
  // A refusal belongs to the net it was shown on: opening another net, from
  // the menu or through Back and Forward, clears it.
  const [refusalNetId, setRefusalNetId] = useState(netId);
  if (netId !== refusalNetId) {
    setRefusalNetId(netId);
    setCreateRefusal(null);
  }
  const createNewNet = (params: {
    petriNetDefinition: SDCPN;
    title: string;
  }) => {
    try {
      controller.createAndOpen({
        definition: params.petriNetDefinition,
        title: params.title,
      });
      setCreateRefusal(null);
    } catch (error) {
      setCreateRefusal(error instanceof Error ? error.message : String(error));
    }
  };

  const loadPetriNet = (petriNetId: string) => {
    repository.open(petriNetId);
  };
  const notice = unsavedChangeMessage ?? createRefusal;

  const renameCurrentDocument = repository.actions.rename;
  const setTitle =
    currentDocument === null
      ? undefined
      : (title: string) =>
          renameCurrentDocument({
            documentId: currentDocument.documentId,
            title,
          });
  const brunchEditor = useMemo(
    () =>
      activeHandle === null
        ? null
        : {
            handle: activeHandle.handle,
            readTitle: () => activeHandle.document.title,
          },
    [activeHandle],
  );
  const brunchOpenDocument = useMemo(
    () =>
      currentNetId === null
        ? null
        : { documentId: currentNetId, editor: brunchEditor },
    [currentNetId, brunchEditor],
  );
  const brunch = useBrunchAssistant({
    actorKey: brunchActorKey,
    // The website calls Brunch from the browser, which may reach a Brunch
    // that predates the actor header. Temporary: drop once the website sends
    // the actor from its own server-side hop.
    legacyActorHeader: true,
    chatEndpoint: brunchPreviewConfig.chatEndpoint,
    selected: brunchShown,
    starterChips: brunchStarterChips,
    openDocument: brunchOpenDocument,
    voice: {
      enabled: voicePreferenceReady && voiceEnabled && realtimePreferenceReady,
      realtime: realtimeEnabled,
    },
    interviewBudget: {
      enabled: interviewBudgetPreferenceReady && interviewBudgetEnabled,
      level: interviewBudgetLevel,
      setLevel: setInterviewBudgetLevel,
    },
    words: { enabled: wordsPreferenceReady && wordsEnabled },
    highlightCode: true,
  });

  if (repository.status.state === "ready" && currentDocument === null) {
    return (
      <StatusPage
        title="Local document not found"
        body="Documents are saved in the browser that created them. Open this link in that browser, or go back to your documents."
      />
    );
  }

  if (
    repository.status.state === "loading" ||
    currentDocument === null ||
    !activeHandle ||
    activeHandle.document.documentId !== currentDocument.documentId
  ) {
    return <p>Loading document…</p>;
  }

  return (
    <div
      style={{
        height: "100vh",
        position: "relative",
        width: "100vw",
      }}
    >
      {notice !== null ? <UnsavedChangeNotice message={notice} /> : null}
      <CommandRegistryProvider>
        {/* Brunch's plugin renders its chat from this, inside the editor. */}
        <BrunchAssistantContext
          value={{ assistant: brunch.assistant, show: showBrunch }}
        >
          <Petrinaut
            handle={activeHandle.handle}
            existingNets={existingNets}
            createNewNet={createNewNet}
            loadPetriNet={loadPetriNet}
            navigation={navigation}
            plugins={plugins}
            readonly={false}
            setTitle={setTitle}
            slots={{
              settingsLabs: brunchPreviewConfig.isBrunchConfigured ? (
                <AssistantLabsSettings
                  brunchActive={brunchShown}
                  interviewBudgetEnabled={interviewBudgetEnabled}
                  interviewBudgetPreferenceReady={
                    interviewBudgetPreferenceReady
                  }
                  openAIVoiceConfig={brunch.openAIVoiceConfig}
                  realtimeEnabled={realtimeEnabled}
                  realtimePreferenceReady={realtimePreferenceReady}
                  setInterviewBudgetEnabled={setInterviewBudgetEnabled}
                  setRealtimeEnabled={setRealtimeEnabled}
                  setVoiceEnabled={setVoiceEnabled}
                  voiceEnabled={brunchShown && voiceEnabled}
                  voicePreferenceReady={voicePreferenceReady}
                  wordsEnabled={wordsEnabled}
                  wordsPreferenceReady={wordsPreferenceReady}
                  setWordsEnabled={setWordsEnabled}
                />
              ) : undefined,
            }}
            title={currentDocument.title}
          />
        </BrunchAssistantContext>
      </CommandRegistryProvider>
    </div>
  );
};
