import { use } from "react";

import { IconFillContext } from "../filled-shape";

const TelescopeTube = () => {
  const filled = use(IconFillContext);

  if (!filled) {
    return <path d="M5 7.25H10V5.5H21V12.5H10V10.75H5ZM5 9H1.5M10 7.25v3.5" />;
  }

  return (
    <>
      <path
        d="M5 7.25h4v3.5H5ZM11 5.5H21V12.5H11Z"
        fill="currentColor"
        stroke="none"
      />
      <path d="M5 9H1.5" />
      <path d="M11 5.5H21V12.5H11M9 10.75H5V7.25H9" />
    </>
  );
};

export const telescopeGeometry = (
  <g fill="none">
    <g transform="rotate(-25 12 9)">
      <TelescopeTube />
    </g>
    <path d="M12 12.7V14l-5 8M12 14l5 8" />
  </g>
);
