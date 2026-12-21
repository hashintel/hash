import { createContext, use, useEffect, type ReactNode } from "react";

import { css } from "@hashintel/ds-helpers/css";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";
import { usePluginService } from "@hashintel/petrinaut/ui/plugin";

import {
  brunchEditorPlugin,
  type BrunchEditorApi,
} from "../hosts/petrinaut/editor-api";

/** The plugin `api` for the chat's components, set by `AiAssistantPanel`. */
export const AiAssistantEditorApiContext =
  createContext<BrunchEditorApi | null>(null);

/** The plugin `api` of the chat around the calling component. */
export const useAiAssistantEditorApi = (): BrunchEditorApi => {
  const api = use(AiAssistantEditorApiContext);
  if (api === null) {
    throw new Error("Chat components must render inside AiAssistantPanel.");
  }

  return api;
};

const missingPluginStyle = css({
  padding: "2",
  borderRadius: "md",
  backgroundColor: "red.a10",
  color: "neutral.s100",
  fontSize: "xs",
  lineHeight: "relaxed",
});

/**
 * Renders `children` with the Brunch plugin's `api`. The editor shows its view
 * only after every plugin has run, so a missing `api` means the host left the
 * plugin out or it failed: the card says so and the failure is reported,
 * rather than an approval waiting with nothing to answer it.
 */
export const WithBrunchEditorApi = ({
  children,
}: {
  children: (api: BrunchEditorApi) => ReactNode;
}) => {
  const api = usePluginService(brunchEditorPlugin);
  const { captureException } = use(ErrorTrackerContext);
  const missing = api === undefined;
  useEffect(() => {
    if (missing) {
      captureException(new Error("The Brunch editor plugin is not running"), {
        source: "brunch.editor-plugin",
      });
    }
  }, [missing, captureException]);

  return api === undefined ? (
    <p className={missingPluginStyle} role="alert">
      Brunch can’t show this card because its editor plugin isn’t running.
    </p>
  ) : (
    children(api)
  );
};
