import { useState } from "react";

import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import { sirModel } from "@hashintel/petrinaut-core/examples";
import { menuPlugin, Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import { hostFontFamily } from "../../../shared/host-font-family";
import { BrowserOptimizationProvider } from "../optimization-demo/browser-optimization-provider";
import { AssistantChat } from "../plugins/petrinaut-ai/chat/assistant-chat";
import {
  chatWindowKinds,
  chatWindows,
} from "../plugins/petrinaut-ai/chat/chat-windows";
import { createExperimentDemoTransport } from "./create-experiment-demo-transport";

import type { PetrinautAiMessage } from "../plugins/petrinaut-ai/chat/ai-message";

const introduction: PetrinautAiMessage[] = [
  {
    id: "experiment-demo-introduction",
    role: "assistant",
    parts: [
      {
        type: "text",
        text: "Let's explore an illustrative outbreak model. Ask how to compare its runs or search different starting infection levels.",
      },
    ],
  },
];

const DemoAssistantPlugin = definePetrinautPlugin({
  id: "website.ai-experiments-demo",
  name: "Demo assistant",
  description: "A scripted conversation that runs real experiments.",
  author: "HASH",
  access: {
    document: "write",
    experiments: "write",
    editor: "write",
    windows: "write",
  },
  assistant: true,
  windowKinds: chatWindowKinds,
});

const useDemoAssistantPlugin: PluginHook<typeof DemoAssistantPlugin> = (
  api,
) => {
  const [transport] = useState(createExperimentDemoTransport);

  return {
    assistant: {
      content: (
        <AssistantChat
          api={api}
          messages={introduction}
          transport={transport}
        />
      ),
    },
    windowKinds: chatWindows(api),
  };
};

/** A scripted assistant whose conversation runs real experiments. */
const aiExperimentsDemoPlugin = DemoAssistantPlugin(useDemoAssistantPlugin);

const aiExperimentsDemoPlugins = [menuPlugin, aiExperimentsDemoPlugin];

export const AiExperimentsDemo = () => {
  const [handle] = useState(() =>
    createJsonDocHandle({
      id: "ai-experiments-demo",
      initial: structuredClone(sirModel.petriNetDefinition),
    }),
  );

  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <div
        style={{
          padding: "12px 20px",
          background: "#eaf5ff",
          color: "#174368",
          fontSize: 14,
          fontFamily: hostFontFamily,
        }}
      >
        <strong>SIR model demo.</strong> Scripted conversation · live simulation
        results.
      </div>
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        <BrowserOptimizationProvider>
          <Petrinaut
            handle={handle}
            title="Outbreak experiments"
            hideNetManagementControls="except-title"
            plugins={aiExperimentsDemoPlugins}
          />
        </BrowserOptimizationProvider>
      </div>
    </main>
  );
};
