import { Box, Typography } from "@mui/material";
import { isUiNodeInputAttributes } from "@ory/integrations/ui";
import { useCallback, useMemo, useRef, useState } from "react";

import { TextField } from "@hashintel/design-system";

import { isProduction } from "../../lib/config";
import { Button } from "../../shared/ui";
import { AuthHeading } from "./auth-heading";
import { AuthPaper } from "./auth-paper";
import { mustGetCsrfTokenFromFlow, oryKratosClient } from "./ory-kratos";
import { sendSiteIdentity } from "./send-site-identity";
import { useKratosErrorHandler } from "./use-kratos-flow-error-handler";

import type { VerificationFlow } from "@ory/client";
import type { AxiosError } from "axios";
import type { FormEventHandler, FunctionComponent } from "react";

type VerifyEmailStepProps = {
  email: string;
  /** An error message to display initially (e.g. from a failed auto-verify attempt). */
  initialError?: string;
  /**
   * An existing verification flow ID (e.g. from Ory's `continue_with` after
   * registration). If provided, the flow is fetched on mount so the code input
   * is shown immediately without sending an additional email.
   */
  initialVerificationFlowId?: string;
  onVerified: () => void | Promise<void>;
};

export const VerifyEmailStep: FunctionComponent<VerifyEmailStepProps> = ({
  email,
  initialError,
  initialVerificationFlowId,
  onVerified,
}) => {
  const [flow, setFlow] = useState<VerificationFlow>();
  const [code, setCode] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | undefined>(
    initialError,
  );
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);

  const { handleFlowError } = useKratosErrorHandler({
    flowType: "verification",
    setFlow,
    setErrorMessage,
  });

  /**
   * Use a ref so that callbacks don't depend on the identity of
   * `handleFlowError`, which changes when `authenticatedUser` updates in the
   * auth context.
   */
  const handleFlowErrorRef = useRef(handleFlowError);
  handleFlowErrorRef.current = handleFlowError;

  /**
   * The active flow ID – either from a flow we created in this session, or
   * passed in from the registration response's `continue_with`.
   */
  const activeFlowId = flow?.id ?? initialVerificationFlowId;

  const extractCodeValue = useCallback((nextFlow: VerificationFlow) => {
    const codeInputNode = nextFlow.ui.nodes.find(
      ({ attributes }) =>
        isUiNodeInputAttributes(attributes) && attributes.name === "code",
    );

    if (
      codeInputNode &&
      isUiNodeInputAttributes(codeInputNode.attributes) &&
      "value" in codeInputNode.attributes &&
      typeof codeInputNode.attributes.value === "string"
    ) {
      setCode(codeInputNode.attributes.value);
    }
  }, []);

  const createAndSendVerificationCode = useCallback(() => {
    if (!email) {
      setErrorMessage("Could not determine the email address to verify.");
      return;
    }

    setErrorMessage(undefined);
    setCode("");
    setSendingCode(true);

    void oryKratosClient
      .createBrowserVerificationFlow()
      .then(async ({ data: verificationFlow }) =>
        oryKratosClient.updateVerificationFlow({
          flow: verificationFlow.id,
          updateVerificationFlowBody: {
            method: "code",
            email,
            csrf_token: mustGetCsrfTokenFromFlow(verificationFlow),
          },
        }),
      )
      .then(({ data }) => {
        setFlow(data);
        extractCodeValue(data);
      })
      .catch((error: AxiosError) => handleFlowErrorRef.current(error))
      .catch((error: AxiosError<VerificationFlow>) => {
        if (error.response?.status === 400) {
          setFlow(error.response.data);
          return;
        }

        return Promise.reject(error);
      })
      .finally(() => setSendingCode(false));
  }, [email, extractCodeValue]);

  const codeInputUiNode = useMemo(
    () =>
      flow?.ui.nodes.find(
        ({ attributes }) =>
          isUiNodeInputAttributes(attributes) && attributes.name === "code",
      ),
    [flow],
  );

  const submitCode = useCallback(
    (codeToSubmit: string) => {
      if (!activeFlowId || !codeToSubmit) {
        return;
      }

      setVerifyingCode(true);

      let succeeded = false;

      const getFlowForSubmission = flow
        ? Promise.resolve(flow)
        : oryKratosClient
            .getVerificationFlow({ id: activeFlowId })
            .then(({ data }) => {
              setFlow(data);
              return data;
            });

      void getFlowForSubmission
        .then((resolvedFlow) =>
          oryKratosClient.updateVerificationFlow({
            flow: resolvedFlow.id,
            updateVerificationFlowBody: {
              method: "code",
              code: codeToSubmit,
              csrf_token: mustGetCsrfTokenFromFlow(resolvedFlow),
            },
          }),
        )
        .then(async ({ data: updatedFlow, headers }) => {
          if (updatedFlow.state === "passed_challenge") {
            void sendSiteIdentity(headers["x-site-identity"]);
            await onVerified();
            succeeded = true;
          } else {
            // Kratos returns 200 even when the code is invalid – the error
            // details are inside the flow's `ui.messages` / node messages.
            setFlow(updatedFlow);
          }
        })
        .catch(async (error: AxiosError) => {
          await handleFlowErrorRef.current(error);
        })
        .catch((error: AxiosError<VerificationFlow>) => {
          if (error.response?.status === 400) {
            setFlow(error.response.data);
            return;
          }

          return Promise.reject(error);
        })
        .finally(() => {
          // Only reset on failure – on success, onVerified triggers navigation.
          if (!succeeded) {
            setVerifyingCode(false);
          }
        });
    },
    [activeFlowId, flow, onVerified],
  );

  const handleSubmit: FormEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    submitCode(code);
  };

  return (
    <AuthPaper>
      <AuthHeading>Verify your email address</AuthHeading>
      <Typography
        sx={{
          fontSize: 16,
          color: ({ palette }) => palette.gray[70],
          mb: 3,
        }}
      >
        {activeFlowId ? (
          `Enter the verification code sent to ${email}`
        ) : (
          <>
            We've sent a verification code to <strong>{email}</strong>. Click
            the link in the email to verify instantly, or request a new code
            below to enter manually.
          </>
        )}
      </Typography>
      <Box
        component="form"
        onSubmit={handleSubmit}
        sx={{
          display: "flex",
          flexDirection: "column",
          rowGap: 1.5,
          width: "100%",
        }}
      >
        {activeFlowId ? (
          <>
            <TextField
              label="Verification code"
              type="text"
              autoComplete="one-time-code"
              placeholder="Enter your verification code"
              value={code}
              onChange={({ target }) => {
                const value = target.value;
                setCode(value);

                if (/^\d{6}$/.test(value)) {
                  submitCode(value);
                }
              }}
              error={
                !!codeInputUiNode?.messages.find(({ type }) => type === "error")
              }
              helperText={codeInputUiNode?.messages.map(({ id, text }) => (
                <Typography key={id}>{text}</Typography>
              ))}
              required
              inputProps={{
                maxLength: 6,
                inputMode: "numeric",
                pattern: "[0-9]{6}",
              }}
            />
            <Button
              type="submit"
              disabled={!code || verifyingCode || sendingCode}
            >
              {verifyingCode ? "Verifying..." : "Verify"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={createAndSendVerificationCode}
              disabled={sendingCode || verifyingCode}
            >
              {sendingCode ? "Resending..." : "Resend verification email"}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            onClick={createAndSendVerificationCode}
            disabled={sendingCode}
          >
            {sendingCode ? "Sending..." : "Send a new verification code"}
          </Button>
        )}
        {flow?.ui.messages?.map(({ id, text, type }) => (
          <Typography
            key={id}
            sx={{
              fontSize: 14,
              color: ({ palette }) =>
                type === "error" ? palette.error.main : palette.gray[70],
            }}
          >
            {text}
          </Typography>
        ))}
        {errorMessage ? <Typography>{errorMessage}</Typography> : null}
      </Box>
      {!isProduction ? (
        <Typography
          sx={{
            mt: 2,
            fontSize: 13,
            color: ({ palette }) => palette.gray[50],
            textAlign: "center",
          }}
        >
          <strong>[DEV]</strong> check{" "}
          <a
            href="http://localhost:4436"
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "inherit", fontWeight: 700 }}
          >
            MailSlurper (localhost:4436)
          </a>{" "}
          for the verification email.
        </Typography>
      ) : null}
    </AuthPaper>
  );
};
