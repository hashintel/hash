import { Box, Tooltip, useMediaQuery, useTheme } from "@mui/material";

import { useHashInstance } from "../../../components/hooks/use-hash-instance";
import { useLogoutFlow } from "../../../components/hooks/use-logout-flow";
import { useAuthInfo } from "../../../pages/shared/auth-info-context";
import { CheckRegularIcon } from "../../icons/check-regular-icon";
import { HashLockup } from "../../icons/hash-lockup";
import { Button, Link } from "../../ui";
import { usePendingActionsCount } from "../../use-pending-actions-count";
import { AccountDropdown } from "./account-dropdown";
import { ActionsDropdown } from "./actions-dropdown";
import { MessagesLink } from "./messages-link";
// import { SearchBar } from "./search-bar";
import { HeaderIconButtonWithCount } from "./shared/header-icon-button-with-count";

import type { FunctionComponent, ReactNode } from "react";

const Nav: FunctionComponent<{ children?: ReactNode }> = ({ children }) => (
  <Box
    component="nav"
    sx={{
      width: "100%",
      display: "flex",
      justifyContent: "space-between",
      px: { xs: 2, md: 2.5 },
    }}
  >
    {children}
  </Box>
);

export const HEADER_HEIGHT = 60;

export const PageHeader: FunctionComponent = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const { authenticatedUser } = useAuthInfo();
  const { hashInstance } = useHashInstance();
  const { logout } = useLogoutFlow();
  const numberOfPendingActions = usePendingActionsCount();

  return (
    <Box
      component="header"
      sx={({ palette }) => ({
        background: palette.common.white,
        borderBottom: `1px solid ${palette.gray[20]}`,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        height: HEADER_HEIGHT,
      })}
    >
      <Nav>
        <Box
          sx={{
            display: "flex",
            justifyContent: {
              xs: "space-between",
              md: "unset",
            },
            width: isMobile && authenticatedUser ? "100%" : undefined,
          }}
        >
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Link noLinkStyle href="/">
              <HashLockup
                sx={{
                  height: "1.1rem",
                  marginBottom: "-4px",
                  width: "auto",
                }}
              />
            </Link>
          </Box>
          {/* {authenticatedUser?.accountSignupComplete ? <SearchBar /> : null} */}
        </Box>
        {authenticatedUser ? (
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              columnGap: {
                xs: 1,
                md: 1.5,
              },
            }}
          >
            {authenticatedUser.accountSignupComplete && (
              <>
                <ActionsDropdown />
                <MessagesLink />
                <Tooltip title="Actions" placement="bottom">
                  <Link
                    noLinkStyle
                    href="/actions"
                    aria-label={
                      numberOfPendingActions
                        ? `Actions, ${numberOfPendingActions} pending`
                        : "Actions"
                    }
                    draggable={false}
                  >
                    <HeaderIconButtonWithCount
                      icon={
                        <CheckRegularIcon
                          sx={{ color: theme.palette.blue[70] }}
                        />
                      }
                      count={numberOfPendingActions}
                    />
                  </Link>
                </Tooltip>
              </>
            )}
            <AccountDropdown logout={logout} />
          </Box>
        ) : (
          <Box>
            {/* If there's no hashInstance, we can't reach the server – possibly in maintenance mode */}
            {hashInstance ? (
              <Button
                variant="tertiary_quiet"
                sx={{ mr: 1 }}
                size="xs"
                // navigating to the sign in route instead of showing the sign in modal for now
                // since there's some z-index issues between the sidebar and the modal
                href="/signin"
              >
                Sign In
              </Button>
            ) : null}
            {hashInstance?.properties.userSelfRegistrationIsEnabled ? (
              <Button href="/signup" size={isMobile ? "xs" : "small"}>
                Sign Up
              </Button>
            ) : null}
          </Box>
        )}
      </Nav>
    </Box>
  );
};
