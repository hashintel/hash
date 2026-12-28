import { Box, Typography } from "@mui/material";

import { AsteriskRegularIcon } from "./icon-asterisk-regular";
import { LinkTypeIcon } from "./ontology-icons";

import type { BaseUrl, Entity } from "@blockprotocol/type-system";
import type { SxProps, Theme } from "@mui/material";
import type { ReactElement } from "react";

const iconMask = (icon: string) => {
  const relative = icon.startsWith("/");
  const base = "https://icons.invalid";
  try {
    const url = new URL(icon, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }

    if (relative && (url.origin !== base || url.pathname.startsWith("//"))) {
      return null;
    }

    const href = relative
      ? `${url.pathname}${url.search}${url.hash}`
      : url.href;
    // Keep metadata inside a single quoted CSS URL, outside the generated stylesheet.
    const escaped = href.replace(/["\\\n\r\f]/g, encodeURIComponent);
    return `url("${escaped}") no-repeat center / contain`;
  } catch {
    return null;
  }
};

export const EntityOrTypeIcon = ({
  entity,
  fill,
  fontSize,
  icon,
  isLink,
  sx,
}: {
  entity: Entity | null;
  fill?: string | ((theme: Theme) => string);
  fontSize: number;
  icon?: string | ReactElement | null;
  isLink: boolean;
  sx?: SxProps<Theme>;
}) => {
  const isUrl = typeof icon === "string" && /^(?:https?:\/\/|\/)/i.test(icon);
  const mask = isUrl ? iconMask(icon) : null;

  if (!icon || (isUrl && !mask)) {
    if (isLink) {
      return (
        <LinkTypeIcon
          sx={[
            { stroke: fill ?? "inherit", fontSize },
            ...(Array.isArray(sx) ? sx : [sx]),
          ]}
        />
      );
    }
    return (
      <AsteriskRegularIcon
        sx={[
          { fill: fill ?? "inherit", fontSize },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      />
    );
  }

  /**
   * @todo H-1978 remove hardcoded ReactElement overrides when system types have icons assigned to schema
   */
  if (typeof icon !== "string") {
    return icon;
  }

  if (mask) {
    return (
      <Box
        style={{ WebkitMask: mask, mask }}
        sx={[
          {
            backgroundColor: fill ?? "inherit",
            width: fontSize,
            height: fontSize,
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      />
    );
  }

  /**
   * Pages at least can have an emoji set for the 'icon' property, overriding the type's icon
   */
  const emojiIcon =
    (entity?.properties[
      "https://hash.ai/@h/types/property-type/icon/" as BaseUrl
    ] as string | undefined) ?? icon;

  return (
    <Typography
      fontSize={fontSize}
      sx={[{ lineHeight: 1 }, ...(Array.isArray(sx) ? sx : [sx])]}
    >
      {emojiIcon}
    </Typography>
  );
};
