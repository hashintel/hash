/** What one plugin has turned on and not yet off, so that its host can end it. */
export interface PluginLeases {
  /**
   * Wraps a function that turns something on and returns the function that
   * turns it off. `endAll` also turns off what the wrapped function turned on.
   */
  readonly leased: <Args extends readonly unknown[]>(
    turnOn: (...args: Args) => () => void,
  ) => (...args: Args) => () => void;
  /** Turns off everything still on. */
  readonly endAll: () => void;
}

export const createPluginLeases = (): PluginLeases => {
  const open = new Set<() => void>();

  return {
    leased:
      (turnOn) =>
      (...args) => {
        const turnOff = turnOn(...args);
        const end = () => {
          if (open.delete(end)) {
            turnOff();
          }
        };
        open.add(end);

        return end;
      },
    endAll: () => {
      for (const end of open) {
        end();
      }
    },
  };
};
