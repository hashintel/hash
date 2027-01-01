import { HashSvgIcon } from "./hash-svg-icon";

import type { SvgIconProps } from "@mui/material";

// Compatibility exports for consumers of the original design-system entry point.
export const AtRegularIcon = (props: SvgIconProps) => (
  <HashSvgIcon width="16" height="16" fill="none" {...props} icon="at" />
);

export const BugIcon = (props: SvgIconProps) => (
  <HashSvgIcon {...props} width="512" height="512" fill="none" icon="bug" />
);

export const CircleOneRegularIcon = (props: SvgIconProps) => (
  <HashSvgIcon
    width="512"
    height="512"
    fill="none"
    {...props}
    icon="circleOne"
  />
);

export const IconDiagramRegular = (props: SvgIconProps) => (
  <HashSvgIcon
    {...props}
    width="576"
    height="512"
    fill="none"
    icon="diagramBranch"
  />
);

export const EyeSolidIcon = (props: SvgIconProps) => (
  <HashSvgIcon
    width="576"
    height="512"
    fill="none"
    {...props}
    variant="filled"
    icon="eye"
  />
);

export const ImageRegularIcon = (props: SvgIconProps) => (
  <HashSvgIcon width="512" height="512" fill="none" {...props} icon="image" />
);

export const InputPipeRegularIcon = (props: SvgIconProps) => (
  <HashSvgIcon width="16" height="20" fill="none" {...props} icon="inputPipe" />
);

export const LightbulbOnRegularIcon = (props: SvgIconProps) => (
  <HashSvgIcon
    width="640"
    height="512"
    fill="none"
    {...props}
    icon="lightbulbRays"
  />
);

export const PenToSquareSolidIcon = (props: SvgIconProps) => (
  <HashSvgIcon
    width="512"
    height="512"
    fill="none"
    {...props}
    variant="filled"
    icon="penSquare"
  />
);

export const RulerRegularIcon = (props: SvgIconProps) => (
  <HashSvgIcon width="16" height="16" fill="none" {...props} icon="ruler" />
);
