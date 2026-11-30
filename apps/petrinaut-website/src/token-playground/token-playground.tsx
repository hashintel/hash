/**
 * The token playground: a DialKit panel over the real app that adjusts the
 * design system's color, type and shape tokens live, and shares the result as
 * a link or as JSON. Prototype only.
 */

import "dialkit/styles.css";
import { DialRoot, useDialKitController } from "dialkit";
import { useEffect, useMemo, useRef, useState } from "react";

import { takeSharedRecipe, tuneHashPrefix, tuneSearchParam } from "./boot";
import {
  createDefaultRecipe,
  decodeRecipeDiff,
  diffRecipe,
  encodeRecipeDiff,
  mergeRecipe,
  type Recipe,
} from "./recipe";
import {
  declarationsToCss,
  findTokenRoot,
  readBaseTokens,
  recipeDeclarations,
  resolveColorsToHex,
  type BaseTokens,
} from "./token-css";

type Slider = [value: number, min: number, max: number, step: number];

const hueFolder = () => ({
  hue: [0, -180, 180, 1] satisfies Slider as Slider,
  chroma: [1, 0, 2, 0.01] satisfies Slider as Slider,
  lightness: [0, -0.3, 0.3, 0.005] satisfies Slider as Slider,
  _collapsed: true,
});

const createPanelConfig = (defaults: Recipe) => ({
  neutral: hueFolder(),
  red: hueFolder(),
  orange: hueFolder(),
  yellow: hueFolder(),
  green: hueFolder(),
  blue: hueFolder(),
  purple: hueFolder(),
  pink: hueFolder(),
  type: {
    size: [1, 0.8, 1.3, 0.01] satisfies Slider as Slider,
    leading: [1, 0.8, 1.4, 0.01] satisfies Slider as Slider,
    tracking: [0, -0.03, 0.05, 0.001] satisfies Slider as Slider,
    weightNormal: [
      defaults.type.weightNormal,
      300,
      900,
      5,
    ] satisfies Slider as Slider,
    weightMedium: [
      defaults.type.weightMedium,
      300,
      900,
      5,
    ] satisfies Slider as Slider,
    weightSemibold: [
      defaults.type.weightSemibold,
      300,
      900,
      5,
    ] satisfies Slider as Slider,
    _collapsed: true,
  },
  shape: {
    density: [1, 0.7, 1.4, 0.01] satisfies Slider as Slider,
    roundness: [1, 0, 2.5, 0.05] satisfies Slider as Slider,
    _collapsed: true,
  },
  copyLink: { type: "action" as const, label: "Copy link to this recipe" },
  copyJson: { type: "action" as const, label: "Copy as JSON" },
  reset: { type: "action" as const, label: "Reset" },
});

const copyText = (text: string): void => {
  void navigator.clipboard.writeText(text);
};

const TokenPanel = ({ base, root }: { base: BaseTokens; root: Element }) => {
  const defaults = useMemo(
    () => createDefaultRecipe(base.fontWeights),
    [base.fontWeights],
  );
  const config = useMemo(() => createPanelConfig(defaults), [defaults]);

  const recipeRef = useRef<Recipe>(defaults);
  const resetRef = useRef<() => void>(() => {});

  const dial = useDialKitController("Tokens", config, {
    id: "token-playground",
    onAction: (action) => {
      const recipe = recipeRef.current;
      const diff = diffRecipe(recipe, defaults);

      if (action === "copyLink") {
        const url = new URL(window.location.href);
        url.searchParams.set(tuneSearchParam, "1");
        url.hash = `${tuneHashPrefix.slice(1)}${encodeRecipeDiff(diff)}`;
        copyText(url.toString());
      } else if (action === "copyJson") {
        const declarations = recipeDeclarations(recipe, base, defaults);
        const colorNames = declarations
          .map(([name]) => name)
          .filter((name) => name.startsWith("--colors-"));
        copyText(
          JSON.stringify(
            {
              recipe: diff,
              colors: resolveColorsToHex(root, colorNames),
              other: Object.fromEntries(
                declarations.filter(([name]) => !name.startsWith("--colors-")),
              ),
            },
            null,
            2,
          ),
        );
      } else if (action === "reset") {
        resetRef.current();
      }
    },
  });

  const {
    neutral,
    red,
    orange,
    yellow,
    green,
    blue,
    purple,
    pink,
    type,
    shape,
  } = dial.values;
  const recipe = useMemo<Recipe>(
    () => ({
      colors: { neutral, red, orange, yellow, green, blue, purple, pink },
      type,
      shape,
    }),
    [neutral, red, orange, yellow, green, blue, purple, pink, type, shape],
  );

  const { setValues, resetValues } = dial;
  useEffect(() => {
    recipeRef.current = recipe;
    resetRef.current = resetValues;
  }, [recipe, resetValues]);

  useEffect(() => {
    const encoded = takeSharedRecipe();
    if (encoded === null) {
      return;
    }
    const shared = mergeRecipe(defaults, decodeRecipeDiff(encoded));
    setValues({ ...shared.colors, type: shared.type, shape: shared.shape });
  }, [defaults, setValues]);

  const styleRef = useRef<HTMLStyleElement | null>(null);
  useEffect(() => {
    const style = document.createElement("style");
    style.dataset.tokenPlayground = "";
    document.head.append(style);
    styleRef.current = style;
    return () => {
      style.remove();
      styleRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (styleRef.current) {
      styleRef.current.textContent = declarationsToCss(
        recipeDeclarations(recipe, base, defaults),
      );
    }
  }, [recipe, base, defaults]);

  return <DialRoot productionEnabled position="bottom-right" versions="menu" />;
};

/**
 * Waits for the app to render its token root, reads the design system's own
 * values from it, then shows the panel.
 */
export const TokenPlayground = () => {
  const [found, setFound] = useState<{
    base: BaseTokens;
    root: Element;
  } | null>(null);

  useEffect(() => {
    const look = (): boolean => {
      const root = findTokenRoot();
      if (!root) {
        return false;
      }
      setFound({ base: readBaseTokens(root), root });
      return true;
    };

    if (look()) {
      return;
    }
    const observer = new MutationObserver(() => {
      if (look()) {
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return found ? <TokenPanel base={found.base} root={found.root} /> : null;
};
