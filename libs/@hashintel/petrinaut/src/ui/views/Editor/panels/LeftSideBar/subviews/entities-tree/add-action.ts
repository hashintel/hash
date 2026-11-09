/** An action that adds a definition, or the reason it cannot right now. */
export type AddAction = {
  run: () => void;
  disabled: boolean;
  tooltip: string;
};
