import { Box, buttonClasses, styled, Typography } from "@mui/material";
import { isUiNodeInputAttributes } from "@ory/integrations/ui";
import { useRouter } from "next/router";
import { useContext, useEffect, useMemo, useRef, useState } from "react";

import { TextField } from "@hashintel/design-system";
import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { useHashInstance } from "../components/hooks/use-hash-instance";
import { ArrowRightToBracketRegularIcon } from "../shared/icons/arrow-right-to-bracket-regular-icon";
import { ArrowTurnDownLeftRegularIcon } from "../shared/icons/arrow-turn-down-left-regular-icon";
import { getPlainLayout } from "../shared/layout";
import { Button, Link } from "../shared/ui";
import { AuthHeading } from "./shared/auth-heading";
import { useAuthInfo } from "./shared/auth-info-context";
import { AuthLayout } from "./shared/auth-layout";
import { AuthPaper } from "./shared/auth-paper";
import { formatKratosMessage } from "./shared/format-kratos-message";
import {
  mustGetCsrfTokenFromFlow,
  oryKratosClient,
  uiPathForKratosBrowserRedirect,
} from "./shared/ory-kratos";
import { sendSiteIdentity } from "./shared/send-site-identity";
import { SsoProviderButtons } from "./shared/sso-provider-buttons";
import { useKratosErrorHandler } from "./shared/use-kratos-flow-error-handler";
import { WorkspaceContext } from "./shared/workspace-context";

import type { NextPageWithLayout } from "../shared/layout";
import type { ButtonProps } from "../shared/ui";
import type { LoginFlow } from "@ory/client";
import type { AxiosError } from "axios";
import type { FormEventHandler } from "react";

const SignupButton = styled((props: ButtonProps) => (
  <Button variant="secondary" size="small" {...props} />
))(({ theme }) => ({
  color: theme.palette.common.white,
  background: "#1F2933",
  transition: theme.transitions.create(["background", "box-shadow"]),
  borderColor: "#283644",
  boxShadow: theme.shadows[3],
  "&:hover": {
    background: "#283644",
    boxShadow: theme.shadows[4],
    "&:before": {
      opacity: 0,
    },
  },
}));

const getSafeReturnToPath = (returnTo: string | undefined) => {
  if (!returnTo) {
    return undefined;
  }

  const frontendOrigin = new URL(frontendUrl).origin;
  const redirectUrl = new URL(returnTo, frontendOrigin);
  const redirectPath = redirectUrl.pathname;

  if (redirectUrl.origin !== frontendOrigin) {
    /**
     * This isn't strictly necessary since we're only going to take the path
     * (including query/hash), but useful to have the error reported
     */
    throw new Error(
      `Someone tried to pass an external URL as a redirect: ${returnTo}`,
    );
  }

  if (redirectPath.includes("\\") || redirectPath.includes("//")) {
    /**
     * next/router will error if these are included in the URL, but this makes
     * the error more useful
     */
    throw new Error(
      `Someone tried to pass a malformed URL as a redirect: ${returnTo}`,
    );
  }

  /**
   * After a re-authentication, `return_to` points at Kratos's own
   * `/self-service/settings?flow=<id>` on this origin, which no page serves.
   */
  return (
    uiPathForKratosBrowserRedirect(redirectUrl.href) ??
    `${redirectPath}${redirectUrl.search}${redirectUrl.hash}`
  );
};

const SigninPage: NextPageWithLayout = () => {
  // Get ?flow=... from the URL
  const router = useRouter();
  const { aal2Required, refetch } = useAuthInfo();
  const { updateActiveWorkspaceWebId } = useContext(WorkspaceContext);
  const { hashInstance } = useHashInstance();

  const {
    flow: flowId,
    // Refresh means we want to refresh the session. This is needed, for example, when we want to update the password
    // of a user.
    refresh,
    login_challenge: loginChallenge,
    // AAL = Authorization Assurance Level. This implies that we want to upgrade the AAL, meaning that we want
    // to perform two-factor authentication/verification.
    aal,
  } = router.query;

  const [flow, setFlow] = useState<LoginFlow>();

  const returnTo = useMemo(() => {
    if (typeof router.query.return_to !== "string") {
      return undefined;
    }

    return getSafeReturnToPath(router.query.return_to);
  }, [router.query.return_to]);

  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [totpCode, setTotpCode] = useState<string>("");
  const [lookupSecret, setLookupSecret] = useState<string>("");
  const [useLookupSecretInput, setUseLookupSecretInput] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();

  const { handleFlowError } = useKratosErrorHandler({
    flowType: "login",
    setFlow,
    setErrorMessage,
  });

  useEffect(() => {
    if (!router.isReady) {
      return;
    }

    // Keep the current flow as long as it matches the AAL requested via the
    // URL. After Kratos prompts for an AAL upgrade we navigate from `/signin`
    // to `/signin?aal=aal2` without remounting — the loaded AAL1 flow would
    // otherwise persist and the AAL2 form would never render.
    const wantsAal2 = aal === "aal2";
    const flowIsAal2 = flow?.requested_aal === "aal2";
    if (flow && wantsAal2 === flowIsAal2) {
      return;
    }

    // Fetch by `?flow=…` only on the first attempt (no flow loaded yet).
    // Once we've loaded a flow and it turned out to be at the wrong AAL,
    // the stale flow id must not be re-fetched in a loop — we fall through
    // to creating a fresh flow at the correct AAL.
    if (flowId && !flow) {
      oryKratosClient
        .getLoginFlow({ id: String(flowId) })
        .then(({ data }) => setFlow(data))
        .catch(handleFlowError);
      return;
    }

    oryKratosClient
      .createBrowserLoginFlow({
        refresh: Boolean(refresh),
        aal: aal ? String(aal) : undefined,
        returnTo,
        loginChallenge:
          typeof loginChallenge === "string" ? loginChallenge : undefined,
      })
      .then(({ data }) => setFlow(data))
      .catch(handleFlowError);
  }, [
    flowId,
    loginChallenge,
    router,
    router.isReady,
    returnTo,
    aal,
    refresh,
    flow,
    handleFlowError,
  ]);

  const isAal2Flow = useMemo(
    () =>
      flow?.requested_aal === "aal2" ||
      flow?.ui.nodes.some(({ group }) =>
        ["totp", "lookup_secret"].includes(group),
      ) === true,
    [flow],
  );

  const emailInputUiNode = flow?.ui.nodes.find(
    ({ attributes }) =>
      isUiNodeInputAttributes(attributes) &&
      attributes.name === "traits.emails",
  );

  const identifierNode = flow?.ui.nodes.find(
    ({ attributes }) =>
      isUiNodeInputAttributes(attributes) && attributes.name === "identifier",
  );

  // Pre-fill email from Kratos flow (e.g., during account linking).
  // Keyed on flow.id so it only runs once per flow, not on every re-render.
  const passwordRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (identifierNode && isUiNodeInputAttributes(identifierNode.attributes)) {
      const prefilled = identifierNode.attributes.value;
      if (typeof prefilled === "string" && prefilled) {
        setEmail(prefilled);
        // Focus password field since email is already filled
        requestAnimationFrame(() => passwordRef.current?.focus());
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally only on flow change
  }, [flow?.id]);

  const passwordInputUiNode = flow?.ui.nodes.find(
    ({ attributes }) =>
      isUiNodeInputAttributes(attributes) && attributes.name === "password",
  );

  const totpInputUiNode = flow?.ui.nodes.find(
    ({ attributes }) =>
      isUiNodeInputAttributes(attributes) && attributes.name === "totp_code",
  );

  const lookupSecretInputUiNode = flow?.ui.nodes.find(
    ({ attributes }) =>
      isUiNodeInputAttributes(attributes) &&
      attributes.name === "lookup_secret",
  );

  const handleValidationError = (err: AxiosError<LoginFlow>) => {
    if (err.response?.status === 400) {
      setFlow(err.response.data);
      return;
    }

    if (err.response?.status === 429) {
      setErrorMessage("Too many attempts, please try again shortly.");
      return;
    }

    return Promise.reject(err);
  };

  const completeSignin = async (activeFlow: LoginFlow) => {
    const { authenticatedUser } = await refetch();

    if (!authenticatedUser) {
      if (aal2Required) {
        void router.push("/signin?aal=aal2");
        return;
      }

      throw new Error("Could not fetch authenticated user after logging in.");
    }

    updateActiveWorkspaceWebId(authenticatedUser.accountId);
    void router.push(
      returnTo ?? getSafeReturnToPath(activeFlow.return_to) ?? "/",
    );
  };

  const handleSubmit: FormEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();

    if (!flow) {
      throw new Error(
        "No sign in flow available – please try clearing your cookies.",
      );
    }

    if (!isAal2Flow && (!email || !password)) {
      return;
    }

    if (isAal2Flow && !useLookupSecretInput && !totpCode) {
      return;
    }

    if (isAal2Flow && useLookupSecretInput && !lookupSecret) {
      return;
    }

    const csrf_token = mustGetCsrfTokenFromFlow(flow);

    const updateLoginFlowBody = isAal2Flow
      ? useLookupSecretInput
        ? {
            csrf_token,
            method: "lookup_secret" as const,
            lookup_secret: lookupSecret,
          }
        : {
            csrf_token,
            method: "totp" as const,
            totp_code: totpCode,
          }
      : {
          csrf_token,
          method: "password" as const,
          identifier: email,
          password,
        };

    setErrorMessage(undefined);

    void router
      // On submission, add the flow ID to the URL but do not navigate. This prevents the user losing
      // their data when they reload the page.
      .push(
        {
          pathname: "/signin",
          query: {
            ...(returnTo ? { return_to: returnTo } : {}),
            flow: flow.id,
          },
        },
        undefined,
        { shallow: true },
      )
      .then(() =>
        oryKratosClient
          .updateLoginFlow({
            flow: String(flow.id),
            updateLoginFlowBody,
          })
          // We logged in successfully! Let's redirect the user.
          .then(async ({ data: loginResponse, headers }) => {
            if (!isAal2Flow) {
              const redirectAction = loginResponse.continue_with?.find(
                (
                  action,
                ): action is {
                  action: "redirect_browser_to";
                  redirect_browser_to: string;
                } =>
                  action.action === "redirect_browser_to" &&
                  "redirect_browser_to" in action &&
                  typeof action.redirect_browser_to === "string",
              );

              if (redirectAction?.redirect_browser_to) {
                void sendSiteIdentity(headers["x-site-identity"]);
                // Kratos's `redirect_browser_to` is built from
                // `SERVE_PUBLIC_BASE_URL` and can point at a
                // `/self-service/*/browser` path that no frontend route
                // serves. Rewrite to the matching UI route when possible,
                // otherwise fall through to whatever Kratos asked for.
                const redirectTo =
                  uiPathForKratosBrowserRedirect(
                    redirectAction.redirect_browser_to,
                  ) ?? redirectAction.redirect_browser_to;
                void router.push(redirectTo);
                return;
              }

              try {
                await oryKratosClient.toSession();
              } catch (error) {
                const maybeAal2Error = error as AxiosError<{
                  redirect_browser_to?: string;
                }>;

                if (maybeAal2Error.response?.status === 403) {
                  const kratosRedirect =
                    maybeAal2Error.response.data.redirect_browser_to;
                  const redirectTo = kratosRedirect
                    ? (uiPathForKratosBrowserRedirect(kratosRedirect) ??
                      kratosRedirect)
                    : "/signin?aal=aal2";

                  void router.push(redirectTo);
                  return;
                }

                throw error;
              }
            }

            void sendSiteIdentity(headers["x-site-identity"]);
            await completeSignin(flow);
          })
          .catch(handleFlowError)
          .catch(handleValidationError),
      );
  };

  const { userSelfRegistrationIsEnabled } = hashInstance?.properties ?? {};

  return (
    <AuthLayout
      headerEndAdornment={
        <SignupButton
          endIcon={<ArrowRightToBracketRegularIcon />}
          href={returnTo?.startsWith("/signup") ? returnTo : "/signup"}
          disabled={!userSelfRegistrationIsEnabled}
        >
          Sign up
        </SignupButton>
      }
    >
      <Box
        sx={{
          width: "100%",
          display: "flex",
          gap: 5.75,
          justifyContent: "center",
          alignItems: "center",
          flexDirection: {
            xs: "column",
            md: "row",
          },
        }}
      >
        <AuthPaper
          sx={{
            flexGrow: 1,
            maxWidth: 600,
          }}
        >
          <AuthHeading>
            {isAal2Flow
              ? "Enter your authentication code"
              : "Sign in to your account"}
          </AuthHeading>
          <Box
            component="form"
            onSubmit={handleSubmit}
            sx={{
              display: "flex",
              flexDirection: "column",
              maxWidth: 500,
              gap: 1,
            }}
          >
            {flow?.ui.messages && flow.ui.messages.length > 0 && (
              <Box
                sx={{
                  p: 2,
                  borderRadius: 1,
                  backgroundColor: ({ palette }) =>
                    flow.ui.messages?.some((msg) => msg.type === "error")
                      ? palette.red[10]
                      : palette.blue[10],
                  border: ({ palette }) =>
                    `1px solid ${flow.ui.messages?.some((msg) => msg.type === "error") ? palette.red[30] : palette.blue[30]}`,
                }}
              >
                {flow.ui.messages.map((message) => (
                  <Typography
                    key={message.id}
                    variant="smallTextParagraphs"
                    sx={{
                      color: ({ palette }) =>
                        message.type === "error"
                          ? palette.red[80]
                          : palette.blue[80],
                    }}
                  >
                    {formatKratosMessage(message)}
                  </Typography>
                ))}
              </Box>
            )}
            {isAal2Flow ? (
              <>
                <Typography sx={{ color: ({ palette }) => palette.gray[70] }}>
                  Open your authenticator app and enter the code to continue.
                </Typography>
                <TextField
                  label={
                    useLookupSecretInput ? "Backup code" : "Authenticator code"
                  }
                  type="text"
                  autoComplete="one-time-code"
                  autoFocus
                  placeholder={
                    useLookupSecretInput
                      ? "Enter your backup code"
                      : "Enter your authentication code"
                  }
                  value={useLookupSecretInput ? lookupSecret : totpCode}
                  inputProps={{
                    "data-1p-ignore": false,
                    "data-testid": "signin-aal2-code-input",
                  }}
                  onChange={({ target }) => {
                    if (useLookupSecretInput) {
                      setLookupSecret(target.value);
                    } else {
                      setTotpCode(target.value);
                    }
                  }}
                  error={
                    !!(useLookupSecretInput
                      ? lookupSecretInputUiNode?.messages.find(
                          ({ type }) => type === "error",
                        )
                      : totpInputUiNode?.messages.find(
                          ({ type }) => type === "error",
                        ))
                  }
                  helperText={
                    useLookupSecretInput
                      ? lookupSecretInputUiNode?.messages.map(
                          ({ id, text }) => (
                            <Typography key={id}>{text}</Typography>
                          ),
                        )
                      : totpInputUiNode?.messages.map(({ id, text }) => (
                          <Typography key={id}>{text}</Typography>
                        ))
                  }
                  required
                />
                <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap" }}>
                  <Button type="submit" data-testid="signin-aal2-submit-button">
                    Verify and continue
                  </Button>
                  <Button
                    type="button"
                    variant="tertiary"
                    data-testid="signin-aal2-toggle-method-button"
                    onClick={() => {
                      setUseLookupSecretInput((currentValue) => !currentValue);
                      setErrorMessage(undefined);
                    }}
                  >
                    {useLookupSecretInput
                      ? "Use an authenticator code instead"
                      : "Use a backup code instead"}
                  </Button>
                </Box>
              </>
            ) : (
              <>
                <TextField
                  label="Email address"
                  type="email"
                  autoComplete="email"
                  autoFocus
                  placeholder="Enter your email address"
                  value={email}
                  onChange={({ target }) => setEmail(target.value)}
                  error={
                    !!emailInputUiNode?.messages.find(
                      ({ type }) => type === "error",
                    )
                  }
                  helperText={emailInputUiNode?.messages.map(({ id, text }) => (
                    <Typography key={id}>{text}</Typography>
                  ))}
                  required
                  inputProps={{ "data-1p-ignore": false }}
                />
                <TextField
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  inputRef={passwordRef}
                  placeholder="Enter your password"
                  value={password}
                  onChange={({ target }) => setPassword(target.value)}
                  error={
                    !!passwordInputUiNode?.messages.find(
                      ({ type }) => type === "error",
                    )
                  }
                  helperText={passwordInputUiNode?.messages.map(
                    ({ id, text }) => (
                      <Typography key={id}>{text}</Typography>
                    ),
                  )}
                  required
                  inputProps={{ "data-1p-ignore": false }}
                  // eslint-disable-next-line react/jsx-no-duplicate-props
                  InputProps={{
                    endAdornment: (
                      <Button
                        type="submit"
                        variant="tertiary_quiet"
                        // The login flow is fetched asynchronously – submitting
                        // before it has loaded cannot succeed.
                        disabled={!flow}
                        sx={{
                          /** @todo: replace this with a blue from the design system */
                          color: "#2482FF",
                          "&:hover": {
                            color: "#2482FF",
                          },
                          [` .${buttonClasses.endIcon} svg`]: {
                            color: "#2482FF",
                          },
                        }}
                        endIcon={<ArrowTurnDownLeftRegularIcon />}
                      >
                        Submit
                      </Button>
                    ),
                  }}
                />
                <Link
                  href={`/recovery${email ? `?email=${encodeURIComponent(email)}` : ""}`}
                  sx={{
                    color: ({ palette }) => palette.gray[70],
                    fontSize: 14,
                    textDecorationColor: "currentcolor",
                    "&:hover": {
                      color: ({ palette }) => palette.gray[90],
                    },
                  }}
                >
                  Forgot your password?
                </Link>
              </>
            )}
            {errorMessage ? (
              <Typography
                sx={{ color: ({ palette }) => palette.red[70] }}
                variant="smallTextParagraphs"
              >
                {errorMessage}
              </Typography>
            ) : null}
          </Box>
        </AuthPaper>
        <Box sx={{ maxWidth: 350 }}>
          <Typography gutterBottom>
            <strong>No account?</strong> No problem.
          </Typography>
          <Button href="/signup" disabled={!userSelfRegistrationIsEnabled}>
            Create a free account
          </Button>
          {flow ? (
            <SsoProviderButtons
              kind="login"
              flow={flow}
              onFlowError={handleFlowError}
            />
          ) : null}
        </Box>
      </Box>
    </AuthLayout>
  );
};

SigninPage.getLayout = getPlainLayout;

export default SigninPage;
