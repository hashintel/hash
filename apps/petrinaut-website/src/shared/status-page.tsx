import { hostFontFamily } from "./host-font-family";

import type { CSSProperties, ReactNode } from "react";

const pageStyle: CSSProperties = {
  alignItems: "center",
  background: "#f3f4f6",
  color: "#101828",
  display: "flex",
  fontFamily: hostFontFamily,
  height: "100vh",
  justifyContent: "center",
  padding: 24,
  width: "100vw",
};

const panelStyle: CSSProperties = {
  background: "#ffffff",
  border: "1px solid #cbcfd7",
  borderRadius: 8,
  boxShadow: "0 8px 24px rgba(16, 24, 40, 0.08)",
  maxWidth: 560,
  padding: 24,
};

const headingStyle: CSSProperties = {
  fontSize: 21,
  lineHeight: "26px",
  margin: "0 0 8px",
};

const bodyStyle: CSSProperties = {
  color: "#4a5565",
  fontSize: 14,
  lineHeight: "20px",
  margin: "0 0 16px",
};

const linkStyle: CSSProperties = {
  color: "#166cff",
  fontSize: 14,
  fontWeight: 700,
};

const defaultHomeLink = (style: CSSProperties) => (
  <a href="/" style={style}>
    Back to Petrinaut
  </a>
);

/** A full-page notice with a way back to the Petrinaut home page. */
export const StatusPage = ({
  body,
  detail,
  homeLink = defaultHomeLink,
  title,
}: {
  body: string;
  detail?: string;
  homeLink?: (style: CSSProperties) => ReactNode;
  title: string;
}) => (
  <main style={pageStyle}>
    <div style={panelStyle}>
      <h1 style={headingStyle}>{title}</h1>
      <p style={bodyStyle}>{body}</p>
      {detail ? <p style={bodyStyle}>{detail}</p> : null}
      {homeLink(linkStyle)}
    </div>
  </main>
);
