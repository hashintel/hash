import { Backdrop, Box, Portal, Slide } from "@mui/material";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useScrollLock } from "@hashintel/ds-components";

import { PropertyTypeDefinition } from "../property-type";
import { SlideStackContext, SlideTabContext } from "./context";
import { DataTypeSlide } from "./data-type-slide";
import { EntitySlide } from "./entity-slide";
import { EntityTypeSlide } from "./entity-type-slide";
import { SlideBackForwardCloseBar } from "./slide-back-forward-close-bar";
import { useSlideNavigation } from "./use-slide-navigation";

import type { SlideItem } from "./types";
import type { SlideEntry } from "./use-slide-navigation";
import type { FunctionComponent, RefObject } from "react";

const SLIDE_WIDTH = 1_000;

const StackSlide = ({
  tab,
  selectTab,
  item,
  open,
  onBack,
  onClose,
  onForward,
  removeItem,
  replaceItem,
  slideRef,
  slideContainerRef,
  stackPosition,
}: {
  tab?: string;
  selectTab: (tab?: string) => void;
  item: SlideItem;
  open: boolean;
  onBack?: () => void;
  onClose: () => void;
  onForward?: () => void;
  removeItem: () => void;
  replaceItem: (item: SlideItem) => void;
  slideContainerRef: RefObject<HTMLDivElement | null> | null;
  slideRef: RefObject<HTMLDivElement | null>;
  stackPosition: number;
}) => {
  const [animateOut, setAnimateOut] = useState(false);

  const tabContext = useMemo(() => ({ tab, selectTab }), [tab, selectTab]);
  const handleBackClick = useCallback(() => {
    setAnimateOut(true);
    setTimeout(() => {
      setAnimateOut(false);
      onBack?.();
    }, 300);
  }, [setAnimateOut, onBack]);

  return (
    <Slide
      container={slideContainerRef?.current ?? undefined}
      in={open && !animateOut}
      direction="left"
    >
      <Box
        ref={slideRef}
        sx={{
          height: "100%",
          width: SLIDE_WIDTH,
          "--slide-actions-inset": onBack || onForward ? "144px" : "64px",
          position: "fixed",
          top: 0,
          right: 0,
          overflowY: "scroll",
          zIndex: ({ zIndex }) => zIndex.drawer + 2 + stackPosition,
          background: ({ palette }) => palette.gray[10],
        }}
      >
        <SlideBackForwardCloseBar
          onBack={onBack ? handleBackClick : undefined}
          onForward={onForward}
          onClose={onClose}
        />

        <SlideTabContext.Provider value={tabContext}>
          <Box
            sx={{ pt: 1, background: ({ palette }) => palette.common.white }}
          >
            {item.kind === "propertyType" && (
              <PropertyTypeDefinition inSlide propertyTypeId={item.itemId} />
            )}
            {item.kind === "dataType" && (
              <DataTypeSlide
                dataTypeId={item.itemId}
                replaceItem={replaceItem}
              />
            )}
            {item.kind === "entityType" && (
              <EntityTypeSlide
                replaceItem={replaceItem}
                typeUrl={item.itemId}
              />
            )}
            {item.kind === "entity" && (
              <EntitySlide
                {...item}
                entityId={item.itemId}
                removeItem={removeItem}
                replaceItem={replaceItem}
              />
            )}
          </Box>
        </SlideTabContext.Provider>
      </Box>
    </Slide>
  );
};

export const SlideStack: FunctionComponent<{
  currentIndex: number;
  closeSlideStack: () => void;
  items: SlideEntry[];
  replaceItem: (item: SlideItem) => void;
  removeItem: () => void;
  selectIndex: (index: number) => void;
  selectTab: (tab?: string) => void;
  slideContainerRef: RefObject<HTMLDivElement | null> | null;
}> = ({
  currentIndex,
  closeSlideStack,
  items,
  removeItem,
  replaceItem,
  selectIndex,
  selectTab,
  slideContainerRef,
}) => {
  const [animateOut, setAnimateOut] = useState(false);

  useScrollLock(items.length > 0);

  const backdropRef = useRef<HTMLDivElement>(null);

  const handleBack = useCallback(
    () => selectIndex(currentIndex - 1),
    [selectIndex, currentIndex],
  );
  const handleForward = useCallback(
    () => selectIndex(currentIndex + 1),
    [selectIndex, currentIndex],
  );

  const handleClose = useCallback(
    (afterClose?: () => void) => {
      setAnimateOut(true);

      setTimeout(() => {
        setAnimateOut(false);
        closeSlideStack();
        afterClose?.();
      }, 200);
    },
    [closeSlideStack],
  );

  const onEscape =
    items[currentIndex]?.item.onEscape ?? items[0]?.item.onEscape;
  useEffect(() => {
    if (!onEscape || animateOut) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest(
            'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]',
          ))
      ) {
        return;
      }
      event.preventDefault();
      handleClose(onEscape);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [animateOut, handleClose, onEscape]);

  return (
    <Portal container={slideContainerRef?.current ?? undefined}>
      <Backdrop
        onClick={(event) => {
          if (event.target === backdropRef.current) {
            handleClose();
          }
        }}
        ref={backdropRef}
        open={items.length > 0 && !animateOut}
        sx={{ zIndex: ({ zIndex }) => zIndex.drawer + 2 }}
      >
        {items.slice(0, currentIndex + 1).map(({ item, ref, tab }, index) => (
          <StackSlide
            // eslint-disable-next-line react/no-array-index-key
            key={`${index}-${item.itemId}`}
            tab={tab}
            selectTab={selectTab}
            item={item}
            open={!animateOut}
            onBack={index > 0 ? handleBack : undefined}
            onForward={index < items.length - 1 ? handleForward : undefined}
            onClose={() => handleClose()}
            removeItem={removeItem}
            replaceItem={replaceItem}
            slideRef={ref}
            slideContainerRef={slideContainerRef}
            stackPosition={index}
          />
        ))}
      </Backdrop>
    </Portal>
  );
};

export const SlideStackProvider = ({
  children,
  rewriteSlideItemOverride,
}: {
  children: React.ReactNode;
  /**
   * If provided, this function will be called with the item to be added to the slide stack.
   * It can then undergo transformations before being added to the slide stack.
   * The use case that prompted this is Flow outputs, where some entities are not in the db, and are in a 'proposed' state.
   * For these entities, we need to manually provide the subgraph to the EntitySlide.
   * The Flow outputs component (outputs.tsx) achieves this by wrapping components that might add to a stack with its own SlideStackProvider,
   * and can intercept calls for entities being added to the stack, check if they're 'proposed', and if so, provide the subgraph.
   */
  rewriteSlideItemOverride?: (item: SlideItem) => SlideItem;
}) => {
  const {
    items,
    currentIndex,
    pushToSlideStack,
    replaceItem,
    removeItem,
    closeSlideStack,
    dismiss,
    cameFromSlide,
    selectIndex,
    selectTab,
  } = useSlideNavigation(rewriteSlideItemOverride);
  const [slideContainerRef, setSlideContainerRef] =
    useState<RefObject<HTMLDivElement | null> | null>(null);

  const value = useMemo(
    () => ({
      closeSlideStack,
      cameFromSlide,
      currentSlideRef: items[currentIndex]?.ref,
      pushToSlideStack,
      setSlideContainerRef,
      slideContainerRef,
    }),
    [
      closeSlideStack,
      cameFromSlide,
      currentIndex,
      items,
      pushToSlideStack,
      setSlideContainerRef,
      slideContainerRef,
    ],
  );

  return (
    <SlideStackContext.Provider value={value}>
      {children}
      <SlideStack
        closeSlideStack={dismiss}
        currentIndex={currentIndex}
        items={items}
        removeItem={removeItem}
        replaceItem={replaceItem}
        selectIndex={selectIndex}
        selectTab={selectTab}
        slideContainerRef={slideContainerRef}
      />
    </SlideStackContext.Provider>
  );
};
