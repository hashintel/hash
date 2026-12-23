import { createContext, type RefObject, useContext, useState } from "react";

import type { PushToStackFn } from "./types";

type SlideStackContextData = {
  closeSlideStack: () => void;
  cameFromSlide: boolean;
  currentSlideRef?: RefObject<HTMLDivElement | null>;
  pushToSlideStack: PushToStackFn;
  setSlideContainerRef: (ref: RefObject<HTMLDivElement | null> | null) => void;
  slideContainerRef?: RefObject<HTMLDivElement | null> | null;
};

export const SlideStackContext = createContext<SlideStackContextData | null>(
  null,
);

export const useSlideStack = () => {
  const context = useContext(SlideStackContext);

  if (!context) {
    throw new Error("useSlideStack must be used within a SlideStackProvider");
  }

  return context;
};

export const SlideTabContext = createContext<{
  tab?: string;
  selectTab: (tab?: string) => void;
} | null>(null);

export const useSlideTab = () => {
  const context = useContext(SlideTabContext);
  const local = useState<string>();
  return context ? ([context.tab, context.selectTab] as const) : local;
};
