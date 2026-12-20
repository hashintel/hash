import { Slide } from "@archinaut/slides";

import type { CSSProperties, ReactNode } from "react";

/** The deck's one layout: a numbered rule, the claim, and the body set from the foot up. */
export const Page = ({
  index,
  section,
  title,
  children,
}: {
  index: string;
  section: string;
  title: string;
  children: ReactNode;
}) => (
  <Slide className="hm">
    <header className="hm__head">
      <span className="hm__index">{index}</span>
      <span>{section}</span>
    </header>
    <h1 className="hm__title">{title}</h1>
    <div className="hm__body">{children}</div>
  </Slide>
);

/** A line of monospaced text at a weight, a width and a tracking. */
export const Specimen = ({
  children,
  face = "width",
  size,
  weight = 410,
  width = 100,
  tracking = 0,
  features,
}: {
  children: ReactNode;
  face?: "width" | "shipped" | "reference";
  /** In `cqw`: hundredths of the slide's width. */
  size: number;
  weight?: number;
  width?: number;
  /** In em. */
  tracking?: number;
  features?: string;
}) => {
  const style: CSSProperties = {
    fontSize: `${size}cqw`,
    letterSpacing: `${tracking}em`,
    fontFeatureSettings: features,
    ...(face === "reference"
      ? { fontWeight: weight }
      : {
          fontVariationSettings:
            face === "width"
              ? `"wght" ${weight}, "wdth" ${width}`
              : `"wght" ${weight}`,
        }),
  };
  return (
    <div className="hm-specimen" data-face={face} style={style}>
      {children}
    </div>
  );
};

export const Label = ({ name, value }: { name: string; value?: string }) => (
  <div className="hm-label">
    <b>{name}</b>
    {value}
  </div>
);
