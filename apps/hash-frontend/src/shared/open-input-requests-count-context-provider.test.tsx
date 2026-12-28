// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { useEffect } from "react";
import { expect, it, vi } from "vitest";

import { useOpenInputRequestsCount } from "./open-input-requests-count-context";
import { OpenInputRequestsCountContextProvider } from "./open-input-requests-count-context-provider";

const query = vi.hoisted(() => vi.fn());
vi.mock("@apollo/client", () => ({ useQuery: query }));
vi.mock("@local/hash-isomorphic-utils/graphql/queries/flow.queries", () => ({
  getMyOpenInputRequestsQuery: {},
}));
vi.mock("../pages/shared/auth-info-context", () => ({
  useAuthInfo: () => ({ authenticatedUser: { accountSignupComplete: true } }),
}));
vi.mock("./use-poll-interval", () => ({ usePollInterval: () => 1000 }));

const ApprovalList = () => {
  const { registerList, setListCount } = useOpenInputRequestsCount();
  useEffect(registerList, [registerList]);
  useEffect(() => setListCount(7), [setListCount]);
  return null;
};

const Count = () => <span>{useOpenInputRequestsCount().count}</span>;

it("only polls for the count when the last list has unmounted", () => {
  const tree = (lists: number) => (
    <OpenInputRequestsCountContextProvider>
      <Count />
      {lists > 0 && <ApprovalList />}
      {lists > 1 && <ApprovalList />}
    </OpenInputRequestsCountContextProvider>
  );
  const { rerender, getByText, unmount } = render(tree(2));
  expect(getByText("7")).toBeTruthy();
  expect(query.mock.calls.every(([, options]) => options.skip)).toBe(true);
  rerender(tree(1));
  expect(query.mock.lastCall?.[1]).toMatchObject({
    skip: true,
    pollInterval: 0,
  });
  rerender(tree(0));
  expect(query.mock.lastCall?.[1]).toMatchObject({
    skip: false,
    pollInterval: 3000,
  });
  rerender(tree(1));
  expect(query.mock.lastCall?.[1]).toMatchObject({
    skip: true,
    pollInterval: 0,
  });
  unmount();
});
