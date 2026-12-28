import { Box, Stack, Typography } from "@mui/material";

import { CheckRegularIcon } from "../../shared/icons/check-regular-icon";
import { EnvelopeRegularIcon } from "../../shared/icons/envelope-regular-icon";

export const InboxEmptyState = ({ page }: { page: "actions" | "messages" }) => {
  const actions = page === "actions";
  const Icon = actions ? CheckRegularIcon : EnvelopeRegularIcon;
  return (
    <Stack
      role="status"
      alignItems="center"
      sx={{ px: 2, pt: "clamp(48px, 15vh, 160px)", textAlign: "center" }}
    >
      <Box
        sx={{
          display: "grid",
          placeItems: "center",
          width: 52,
          height: 52,
          borderRadius: "50%",
          bgcolor: "blue.20",
          color: "blue.70",
          mb: 2,
        }}
      >
        <Icon sx={{ fontSize: 22, fill: "currentColor" }} />
      </Box>
      <Typography
        component="h1"
        sx={{ fontSize: 20, fontWeight: 600, color: "gray.90", mb: 0.75 }}
      >
        {actions ? "No pending actions" : "No messages yet"}
      </Typography>
      <Typography
        sx={{
          fontSize: 14,
          lineHeight: 1.6,
          color: "gray.70",
          maxWidth: 350,
          textWrap: "balance",
        }}
      >
        {actions
          ? "Invitations, approval requests and drafts that need your attention will appear here."
          : "Mentions, replies and updates from HASH will appear here."}
      </Typography>
    </Stack>
  );
};
