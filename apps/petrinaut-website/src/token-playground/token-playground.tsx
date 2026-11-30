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
  defaultHueTune,
  diffRecipe,
  encodeRecipeDiff,
  hueNames,
  mergeRecipe,
  type HueName,
  type HueTune,
  type Recipe,
} from "./recipe";
import {
  cssColorsToHex,
  declarationsToCss,
  findTokenRoot,
  readBaseTokens,
  recipeDeclarations,
  tunedColor,
  tuneFromPickedColor,
  type BaseTokens,
} from "./token-css";

type Slider = [value: number, min: number, max: number, step: number];

const colorControl = (color: string) => ({
  type: "color" as const,
  default: color,
});

/**
 * Each hue is one color control that starts on the scale's solid step.
 * Picking a color moves every step of that scale by the same amount.
 */
const createPanelConfig = (defaults: Recipe, base: BaseTokens) => ({
  neutral: colorControl(base.solids.neutral),
  red: colorControl(base.solids.red),
  orange: colorControl(base.solids.orange),
  yellow: colorControl(base.solids.yellow),
  green: colorControl(base.solids.green),
  blue: colorControl(base.solids.blue),
  purple: colorControl(base.solids.purple),
  pink: colorControl(base.solids.pink),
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
  const config = useMemo(
    () => createPanelConfig(defaults, base),
    [defaults, base],
  );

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
        const colorHexes = cssColorsToHex(
          root,
          colorNames.map((name) => `var(${name})`),
        );
        copyText(
          JSON.stringify(
            {
              recipe: diff,
              colors: Object.fromEntries(
                colorNames.map((name, index) => [name, colorHexes[index]]),
              ),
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
  const recipe = useMemo<Recipe>(() => {
    const picked = { neutral, red, orange, yellow, green, blue, purple, pink };
    const colors = {} as Record<HueName, HueTune>;
    for (const hueName of hueNames) {
      const solid = base.solids[hueName];
      colors[hueName] =
        picked[hueName].toLowerCase() === solid.toLowerCase()
          ? { ...defaultHueTune }
          : tuneFromPickedColor(root, solid, picked[hueName]);
    }
    return { colors, type, shape };
  }, [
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
    base,
    root,
  ]);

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
    const solids = cssColorsToHex(
      root,
      hueNames.map((hueName) =>
        tunedColor(base.solids[hueName], shared.colors[hueName]),
      ),
    );
    setValues({
      ...Object.fromEntries(
        hueNames.map((hueName, index) => [
          hueName,
          solids[index] ?? base.solids[hueName],
        ]),
      ),
      type: shared.type,
      shape: shared.shape,
    });
  }, [defaults, base, root, setValues]);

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
