/**
 * The slide named in the page's address, so a link lands on it and a reload
 * keeps it. A page embedded as text (`srcdoc`) has an address no script may
 * change; the deck plays there without it.
 */

export const slideInHash = (): string => window.location.hash.slice(1);

export const keepSlideInHash = (id: string): void => {
  if (slideInHash() === id) {
    return;
  }
  try {
    window.history.replaceState(window.history.state, "", `#${id}`);
  } catch {
    // Without it, a reload starts at the first slide.
  }
};
