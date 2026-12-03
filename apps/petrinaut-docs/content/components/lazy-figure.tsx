/**
 * An interactive figure whose code loads when the figure first comes near
 * the viewport, so a reader who never scrolls to it downloads none of it.
 */

import "./diagram.css";
import { type ComponentType, lazy, Suspense, useState } from "react";

/**
 * Stands in for a figure when its code cannot be fetched. Reloading is a
 * button, since the site routes a link inside a page without a reload.
 */
const LoadFailed = () => (
  <p className="pnd-box-note">
    The figure could not load.{" "}
    <button type="button" onClick={() => window.location.reload()}>
      Reload the page
    </button>{" "}
    to try again.
  </p>
);

/** How far outside the viewport a figure is when its code starts to load. */
const loadMargin = "400px";

/**
 * A figure with the caption `title` around the component `load` resolves to.
 * Call it once per figure, where the module is evaluated: the file a page
 * imports then holds this loader alone.
 */
export const lazyFigure = (
  title: string,
  load: () => Promise<ComponentType>,
): ComponentType => {
  // `LoadFailed` when the request fails: the reader is offline, or a newer
  // deployment has replaced the file. Resolving to a component keeps the
  // failure inside the figure. A rejection would reach the boundary of the
  // whole page and replace the guide the reader is in.
  const Loaded = lazy(async () => {
    try {
      return { default: await load() };
    } catch {
      return { default: LoadFailed };
    }
  });

  const LazyFigure = () => {
    const [isNear, setIsNear] = useState(false);

    /** Watches the figure until it first comes near the viewport. */
    const watch = (figure: HTMLElement) => {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setIsNear(true);
            observer.disconnect();
          }
        },
        { rootMargin: loadMargin },
      );
      observer.observe(figure);
      return () => observer.disconnect();
    };

    return (
      <figure className="pnd" ref={watch}>
        <figcaption className="pnd-title">{title}</figcaption>
        {isNear ? (
          <Suspense
            fallback={<p className="pnd-box-note">Loading the figure…</p>}
          >
            <Loaded />
          </Suspense>
        ) : (
          // True in every state the figure can stay in: without JavaScript
          // and in print the code never loads.
          <p className="pnd-box-note">
            An interactive figure. It loads when it scrolls into view, and needs
            JavaScript.
          </p>
        )}
      </figure>
    );
  };
  return LazyFigure;
};
