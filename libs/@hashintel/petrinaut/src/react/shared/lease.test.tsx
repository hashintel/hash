/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, test } from "vitest";

import { createLease, useLeased, type Lease } from "./lease";

afterEach(cleanup);

type Resource = { id: number; disposed: boolean; dispose(): void };

/** A lease of resources numbered in the order they are created. */
const leaseOfResources = () => {
  const created: Resource[] = [];
  const lease = createLease(() => {
    const resource: Resource = {
      id: created.length,
      disposed: false,
      dispose() {
        resource.disposed = true;
      },
    };
    created.push(resource);
    return resource;
  });
  return { lease, created };
};

const Shown = ({ lease }: { lease: Lease<Resource> }) => (
  <output>{useLeased(lease).id}</output>
);

const shown = (created: Resource[]) =>
  created[Number(screen.getByRole("status").textContent)]!;

describe("createLease", () => {
  test("creates the value once, however often it is read", () => {
    const { lease, created } = leaseOfResources();

    expect(lease.get()).toBe(lease.get());
    expect(created).toHaveLength(1);
  });

  test("disposes the value when its last holder lets go, and creates the next anew", () => {
    const { lease, created } = leaseOfResources();
    const first = lease.get();
    const letGo = [lease.hold(), lease.hold()];

    letGo[0]!();
    letGo[0]!();
    expect(first.disposed).toBe(false);
    letGo[1]!();
    expect(first.disposed).toBe(true);

    expect(lease.get()).not.toBe(first);
    expect(created).toHaveLength(2);
  });
});

describe("useLeased", () => {
  test("holds the value while the component is mounted", () => {
    const { lease, created } = leaseOfResources();
    const { unmount } = render(<Shown lease={lease} />);

    expect(created).toHaveLength(1);
    expect(shown(created).disposed).toBe(false);

    unmount();
    expect(created.map(({ disposed }) => disposed)).toEqual([true]);
  });

  test("shows a value that is not disposed under StrictMode, and leaves none behind", () => {
    const { lease, created } = leaseOfResources();
    const { unmount } = render(
      <StrictMode>
        <Shown lease={lease} />
      </StrictMode>,
    );

    const inUse = shown(created);
    expect(inUse.disposed).toBe(false);
    expect(
      created.filter((resource) => resource !== inUse && !resource.disposed),
    ).toEqual([]);

    unmount();
    expect(created.every(({ disposed }) => disposed)).toBe(true);
  });

  test("lets go of the value of a lease it is no longer given", () => {
    const former = leaseOfResources();
    const next = leaseOfResources();
    const { rerender } = render(<Shown lease={former.lease} />);

    rerender(<Shown lease={next.lease} />);

    expect(former.created.map(({ disposed }) => disposed)).toEqual([true]);
    expect(shown(next.created).disposed).toBe(false);
  });
});
