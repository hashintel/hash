import { createRoot } from "react-dom/client";

import { TokenPlayground } from "./token-playground";

/** Renders the playground in its own React root, outside the app's tree. */
export const mountTokenPlayground = (): void => {
  const container = document.createElement("div");
  container.dataset.tokenPlayground = "";
  document.body.append(container);
  createRoot(container).render(<TokenPlayground />);
};
