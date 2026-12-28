import { expect, it, vi } from "vitest";

import { fillNotificationPreview } from "./notification-preview";

const message = (entityId: string) => ({ entity: { entityId } });

it("fills the preview past an inaccessible first page, stopping after four distinct messages", async () => {
  const next = vi
    .fn()
    .mockResolvedValueOnce({ notifications: [message("5")], cursor: [8] })
    .mockResolvedValueOnce({ notifications: [], cursor: [12] })
    .mockResolvedValueOnce({
      notifications: ["5", "13", "14", "15", "16"].map(message),
      cursor: [16],
    });
  expect(
    await fillNotificationPreview({ notifications: [], cursor: [4] }, 4, next),
  ).toEqual(["5", "13", "14", "15"].map(message));
  expect(next.mock.calls).toEqual([[[4]], [[8]], [[12]]]);
});

it("returns a short preview when the last page has no visible targets", async () => {
  expect(
    await fillNotificationPreview(
      { notifications: [message("1")], cursor: [4] },
      4,
      () => Promise.resolve({ notifications: [], cursor: null }),
    ),
  ).toEqual([message("1")]);
});

it("does not ask for another page when the first one is sufficient", async () => {
  const next = vi.fn();
  expect(
    await fillNotificationPreview(
      { notifications: [message("1")], cursor: [1] },
      1,
      next,
    ),
  ).toEqual([message("1")]);
  expect(next).not.toHaveBeenCalled();
});

it("stops a broken cursor from requesting the same page indefinitely", async () => {
  await expect(
    fillNotificationPreview({ notifications: [], cursor: [1] }, 4, () =>
      Promise.resolve({ notifications: [], cursor: [1] }),
    ),
  ).rejects.toThrow("did not advance");
});
