import { use, useEffect, useEffectEvent } from "react";

import { ErrorTrackerContext } from "../host/error-tracker-context";
import { NotificationsContext } from "../notifications/context";

import type { PetrinautLanguage } from "@hashintel/petrinaut-core";

/**
 * Renders nothing: tells the user, and the host's error tracker, that the
 * language server could not start. Without it the editor shows a document
 * nothing checks as one without errors.
 */
export const LanguageServerFailureNotice = ({
  language,
}: {
  language: PetrinautLanguage;
}) => {
  const { addNotification } = use(NotificationsContext);
  const { captureException } = use(ErrorTrackerContext);

  const report = useEffectEvent((failure: string) => {
    captureException(new Error(failure), { source: "language-server.start" });
    addNotification({
      id: "language-server-failure",
      tone: "error",
      message: "Code is not being checked",
      detail: failure,
    });
  });

  useEffect(() => {
    const reportFailure = (failure: string | null) => {
      if (failure !== null) {
        report(failure);
      }
    };
    reportFailure(language.failure.get());
    return language.failure.subscribe(reportFailure);
  }, [language]);

  return null;
};
