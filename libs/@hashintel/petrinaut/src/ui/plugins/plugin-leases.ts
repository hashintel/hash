/** What one plugin has turned on and not yet off, so that its host can end it. */
export interface PluginLeases {
  /**
   * Wraps a function that turns something on and returns the function that
   * turns it off. While no host holds the leases the wrapper turns nothing on:
   * a plugin can keep it, and call it after it has stopped.
   */
  readonly leased: <Args extends readonly unknown[]>(
    turnOn: (...args: Args) => () => void,
  ) => (...args: Args) => () => void;
  /**
   * Lets the wrapped functions turn things on, until the returned function is
   * called. That turns off everything still on.
   */
  readonly hold: () => () => void;
}

export const createPluginLeases = (): PluginLeases => {
  const open = new Set<() => void>();
  let isHeld = false;

  return {
    leased:
      (turnOn) =>
      (...args) => {
        if (!isHeld) {
          return () => {};
        }
        const turnOff = turnOn(...args);
        const end = () => {
          if (open.delete(end)) {
            turnOff();
          }
        };
        open.add(end);

        return end;
      },
    hold: () => {
      isHeld = true;

      return () => {
        isHeld = false;
        for (const end of open) {
          end();
        }
      };
    },
  };
};
