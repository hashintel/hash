// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { acceptOrgInvitationMutation } from "../../graphql/queries/knowledge/org.queries";
import { Invites } from "./invites";

import type * as ApolloClient from "@apollo/client";
import type { ComponentProps } from "react";

const mocks = vi.hoisted(() => ({
  accept: vi.fn(),
  decline: vi.fn(),
  refetch: vi.fn(),
  refetchUser: vi.fn(),
  hasInvite: true,
  error: false,
}));

vi.mock("../../shared/invites-context", () => ({
  useInvites: () => ({
    pendingInvites: mocks.hasInvite
      ? [
          {
            org: { displayName: "Example", shortname: "example" },
            invitedBy: { displayName: "Alice", shortname: "alice" },
            invitationEntityId: "org~invite",
            expiresAt: "2027-01-15T12:00:00Z",
          },
        ]
      : [],
    error: mocks.error,
    refetch: mocks.refetch,
  }),
}));
vi.mock("../shared/auth-info-context", () => ({
  useAuthenticatedUser: () => ({ refetch: mocks.refetchUser }),
}));
vi.mock("../../shared/ui/link", () => ({
  Link: ({ children, href }: ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@apollo/client", async (importOriginal) => ({
  ...(await importOriginal<typeof ApolloClient>()),
  useMutation: (mutation: unknown) => [
    mutation === acceptOrgInvitationMutation ? mocks.accept : mocks.decline,
  ],
}));

afterEach(cleanup);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.refetch.mockResolvedValue(undefined);
  mocks.hasInvite = true;
  mocks.error = false;
});

test("shows the organization, inviter and expiry and refreshes memberships on acceptance", async () => {
  mocks.accept.mockResolvedValue({
    data: { acceptOrgInvitation: { accepted: true } },
  });
  render(<Invites />);
  expect(
    screen.getByRole("link", { name: "Example" }).getAttribute("href"),
  ).toBe("/@example");
  expect(screen.getByRole("link", { name: "Alice" }).getAttribute("href")).toBe(
    "/@alice",
  );
  expect(screen.getByRole("time").getAttribute("dateTime")).toBe(
    "2027-01-15T12:00:00Z",
  );
  fireEvent.click(screen.getByRole("button", { name: "Accept" }));
  expect(
    screen.getByRole("button", { name: "Decline" }).hasAttribute("disabled"),
  ).toBe(true);
  await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce());
  expect(mocks.accept).toHaveBeenCalledWith({
    variables: { orgInvitationEntityId: "org~invite" },
  });
  expect(mocks.refetchUser).toHaveBeenCalledOnce();
});

test("lets the viewer retry a failed decline", async () => {
  mocks.decline
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce({ data: { declineOrgInvitation: true } });
  render(<Invites />);
  const decline = screen.getByRole("button", { name: "Decline" });
  fireEvent.click(decline);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(mocks.refetch).not.toHaveBeenCalled();
  fireEvent.click(decline);
  await waitFor(() => expect(mocks.refetch).toHaveBeenCalledOnce());
  expect(mocks.decline).toHaveBeenCalledWith({
    variables: { orgInvitationEntityId: "org~invite" },
  });
  expect(mocks.refetchUser).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("omits an empty section and offers a retry if the invite query fails", () => {
  mocks.hasInvite = false;
  const { container, rerender } = render(<Invites />);
  expect(container.childElementCount).toBe(0);
  mocks.error = true;
  rerender(<Invites />);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
});
