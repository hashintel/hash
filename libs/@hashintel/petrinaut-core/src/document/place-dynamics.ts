import type { ID, Place } from "../types/sdcpn";

/**
 * The differential equations a place composes, in application order.
 * Ignores `dynamicsEnabled`: `getRunningEquationIds` is the list a run uses.
 */
export const getPlaceDynamicsEquationIds = (
  place: Pick<Place, "dynamics">,
): ID[] => (place.dynamics ?? []).map((term) => term.differentialEquationId);

/** The equations a place runs: the ones it composes, while its dynamics are enabled. */
export const getRunningEquationIds = (
  place: Pick<Place, "dynamics" | "dynamicsEnabled">,
): ID[] => (place.dynamicsEnabled ? getPlaceDynamicsEquationIds(place) : []);

/** Whether the place composes `equationId` anywhere in its dynamics. */
export const placeUsesDifferentialEquation = (
  place: Pick<Place, "dynamics">,
  equationId: ID,
): boolean => getPlaceDynamicsEquationIds(place).includes(equationId);

/**
 * Removes the terms of the place's `dynamics` that reference any of
 * `equationIds`, from the list itself. A place without the key is left
 * without it, and one whose last term goes keeps an empty list.
 */
export const removeDifferentialEquationTerms = (
  place: Pick<Place, "dynamics">,
  equationIds: ReadonlySet<ID>,
): void => {
  const terms = place.dynamics;
  if (terms === undefined) {
    return;
  }
  for (let index = terms.length - 1; index >= 0; index--) {
    if (equationIds.has(terms[index]!.differentialEquationId)) {
      terms.splice(index, 1);
    }
  }
};

/**
 * The place's `dynamics` with every equation id passed through `mapId`, to
 * spread into a copy of the place. Empty for a place without the key, so the
 * copy never gains one.
 */
export const remapPlaceDynamics = (
  place: Pick<Place, "dynamics">,
  mapId: (equationId: ID) => ID,
): Pick<Place, "dynamics"> =>
  place.dynamics === undefined
    ? {}
    : {
        dynamics: place.dynamics.map((term) => ({
          differentialEquationId: mapId(term.differentialEquationId),
        })),
      };
