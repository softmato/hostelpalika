import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connectToDatabase: vi.fn(),
  find: vi.fn(),
  updateMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ connectToDatabase: mocks.connectToDatabase }));

vi.mock("@hostel/db/models/DeviceToken", () => ({
  DeviceTokenModel: {
    find: mocks.find,
    updateMany: mocks.updateMany,
  },
}));

// Which app rings is `client-devices.test.ts`.
vi.mock("@/modules/notifications/client-devices", () => ({ oneAppPerPhone: async (devices: unknown[]) => devices }));

import { sendPushToUsers } from "@/modules/notifications/push.service";
import { deepLinkForNotification } from "@/modules/notifications/push-routing";

/** `find().select().lean()` — the chain the service actually calls. */
function tokensResolveTo(tokens: string[]) {
  mocks.find.mockReturnValue({
    select: () => ({ lean: () => Promise.resolve(tokens.map((token) => ({ token }))) }),
  });
}

function expoRespondsWith(tickets: unknown[]) {
  return vi.fn().mockResolvedValue({
    json: () => Promise.resolve({ data: tickets }),
    ok: true,
  });
}

const payload = {
  body: "Your rent for Bhadra is due in 3 days.",
  category: "PAYMENT",
  data: { invoiceId: "inv-1" },
  title: "Payment due",
};

describe("sendPushToUsers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updateMany.mockResolvedValue({ modifiedCount: 1 });
  });

  it("does nothing when the user has no registered device", async () => {
    tokensResolveTo([]);
    const fetchMock = expoRespondsWith([]);
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendPushToUsers(["user-1"], payload);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ revoked: 0, sent: 0, skipped: true });
  });

  it("sends one message per device and carries a server-decided deep link", async () => {
    tokensResolveTo(["ExponentPushToken[a]", "ExponentPushToken[b]"]);
    const fetchMock = expoRespondsWith([{ status: "ok" }, { status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendPushToUsers(["user-1"], payload);

    expect(result.sent).toBe(2);

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);

    expect(body).toHaveLength(2);
    expect(body[0].to).toBe("ExponentPushToken[a]");
    // The tap target is resolved here, not guessed by the app, so an older
    // build still lands on the right screen.
    expect(body[0].data.path).toBe("/(resident)/payments/inv-1");
    expect(body[0].data.category).toBe("PAYMENT");
  });

  it("de-duplicates a token registered twice so one phone buzzes once", async () => {
    tokensResolveTo(["ExponentPushToken[a]", "ExponentPushToken[a]"]);
    const fetchMock = expoRespondsWith([{ status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    await sendPushToUsers(["user-1", "user-1"], payload);

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toHaveLength(1);
  });

  it("splits into batches of 100, which is Expo's per-request cap", async () => {
    tokensResolveTo(Array.from({ length: 250 }, (_, index) => `token-${index}`));
    const fetchMock = expoRespondsWith(
      Array.from({ length: 100 }, () => ({ status: "ok" })),
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendPushToUsers(["user-1"], payload);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toHaveLength(100);
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toHaveLength(50);
  });

  it("sends the clients' apps apart from ours, each with its own project's token", async () => {
    const rows = [{ token: "ours-1" }, { client: "wow", token: "theirs-1" }, { token: "ours-2" }];
    mocks.find.mockReturnValue({ select: () => ({ lean: () => Promise.resolve(rows) }) });
    vi.stubEnv("EXPO_ACCESS_TOKEN", "our-token");
    vi.stubEnv("EXPO_CLIENTS_ACCESS_TOKEN", "clients-token");
    const fetchMock = expoRespondsWith([{ status: "ok" }, { status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    expect((await sendPushToUsers(["user-1"], payload)).sent).toBe(3);
    expect(fetchMock.mock.calls.map(([, { body, headers }]) => [headers.authorization, JSON.parse(body).map(({ to }: { to: string }) => to)])).toEqual([
      ["Bearer our-token", ["ours-1", "ours-2"]],
      ["Bearer clients-token", ["theirs-1"]],
    ]);
    vi.unstubAllEnvs();
  });

  it("sends a batch again by project when Expo refuses it for one stray token", async () => {
    tokensResolveTo(["a", "stray", "b"]);
    const refusal = { errors: [{ code: "PUSH_TOO_MANY_EXPERIENCE_IDS", details: { "@ours/app": ["a", "b"], "@x/other": ["stray"] } }] };
    const fetchMock = vi.fn(async (_url: string, { body }: { body: string }) => {
      const to = (JSON.parse(body) as { to: string }[]).map((message) => message.to);
      if (to.length === 3) return { ok: false, status: 400, text: async () => JSON.stringify(refusal) };

      return { json: async () => ({ data: to.map((token) => (token === "stray" ? { details: { error: "DeviceNotRegistered" }, status: "error" } : { status: "ok" })) }), ok: true };
    });
    vi.stubGlobal("fetch", fetchMock);

    expect((await sendPushToUsers(["user-1"], payload)).sent).toBe(2);
    expect(mocks.updateMany.mock.calls[0][0]).toEqual({ token: { $in: ["stray"] } });
  });

  it("revokes a token Expo reports as unregistered, and only that one", async () => {
    tokensResolveTo(["good-token", "dead-token"]);
    vi.stubGlobal(
      "fetch",
      expoRespondsWith([
        { status: "ok" },
        { details: { error: "DeviceNotRegistered" }, status: "error" },
      ]),
    );

    const result = await sendPushToUsers(["user-1"], payload);

    expect(result.sent).toBe(1);

    const [filter, update] = mocks.updateMany.mock.calls[0];

    expect(filter.token).toEqual({ $in: ["dead-token"] });
    // REVOKED, not deleted — account-purge owns removal, and deleting here
    // would race a re-registration already in flight.
    expect(update.$set.status).toBe("REVOKED");
  });

  it("leaves a token alone when the failure is not DeviceNotRegistered", async () => {
    tokensResolveTo(["token"]);
    vi.stubGlobal(
      "fetch",
      expoRespondsWith([{ details: { error: "MessageRateExceeded" }, status: "error" }]),
    );

    await sendPushToUsers(["user-1"], payload);

    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("swallows an Expo outage rather than failing the request that wrote the row", async () => {
    tokensResolveTo(["token"]);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));

    await expect(sendPushToUsers(["user-1"], payload)).resolves.toEqual({
      revoked: 0,
      sent: 0,
      skipped: false,
    });
  });

  it("routes an SOS to the urgent channel at high priority", async () => {
    tokensResolveTo(["token"]);
    const fetchMock = expoRespondsWith([{ status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    await sendPushToUsers(["user-1"], {
      body: "Anita triggered an SOS alert.",
      category: "SOS",
      title: "SOS alert",
    });

    const [message] = JSON.parse(fetchMock.mock.calls[0][1].body);

    expect(message.channelId).toBe("urgent");
    expect(message.priority).toBe("high");
    // iOS keeps the phone's alert tone for an SOS, as the channel does on Android.
    expect(message.sound).toBe("default");
    // What lets a foregrounded app keep an SOS audible after the socket chimed.
    expect(message.data.urgent).toBe(true);
  });

  it("sends a notice on the heads-up notices channel at high priority, not as urgent", async () => {
    tokensResolveTo(["token"]);
    const fetchMock = expoRespondsWith([{ status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    await sendPushToUsers(["user-1"], {
      body: "Please put 2–3 of your clothes in the laundry basket.",
      category: "NOTICE",
      data: { noticeId: "notice-1" },
      title: "Clothes Washing Notice",
    });

    const [message] = JSON.parse(fetchMock.mock.calls[0][1].body);

    expect(message.channelId).toBe("notices_v1");
    expect(message.priority).toBe("high");
    expect(message.sound).toBe("water_drop.wav");
    expect(message.data.urgent).toBe(false);
  });

  it("carries the product picture on an order push", async () => {
    tokensResolveTo(["token"]);
    const fetchMock = expoRespondsWith([{ status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    await sendPushToUsers(["user-1"], {
      body: "3 items · NPR 4,500.00 · arriving today between 4 PM and 7 PM",
      category: "STORE_ORDER",
      data: { orderId: "order-1" },
      imageUrl: "https://cdn.example.com/mattress.jpg",
      title: "Order placed",
    });

    const [message] = JSON.parse(fetchMock.mock.calls[0][1].body);

    expect(message.channelId).toBe("default_v2");
    // Everything else names the app's own tone, which is what iOS plays.
    expect(message.sound).toBe("water_drop.wav");
    expect(message.data.urgent).toBe(false);
    expect(message.richContent).toEqual({ image: "https://cdn.example.com/mattress.jpg" });
    expect(message.data.path).toBe("/store/order/order-1");
  });

  it("sends a push with buttons data-only to an Android build that draws it, and only there", async () => {
    mocks.find.mockReturnValue({
      select: () => ({
        lean: () =>
          Promise.resolve([
            {
              capabilities: ["draws-category-pushes"],
              platform: "ANDROID",
              token: "new-android",
              userId: "user-1",
            },
            { capabilities: [], platform: "ANDROID", token: "old-android", userId: "user-2" },
            {
              capabilities: ["draws-category-pushes"],
              platform: "IOS",
              token: "iphone",
              userId: "user-2",
            },
          ]),
      }),
    });
    const fetchMock = expoRespondsWith([{ status: "ok" }, { status: "ok" }, { status: "ok" }]);
    vi.stubGlobal("fetch", fetchMock);

    await sendPushToUsers(["user-1", "user-2"], {
      body: "Your hostel asks at 20:00.",
      category: "NIGHT_STATUS",
      categoryId: "night-status",
      data: { night: "2026-09-14" },
      dataByUser: { "user-1": { answerToken: "one" }, "user-2": { answerToken: "two" } },
      priority: "NORMAL",
      title: "Are you in the hostel tonight?",
    });

    const [drawn, oldBuild, iphone] = JSON.parse(fetchMock.mock.calls[0][1].body);

    // A title would make FCM draw it without the app, and without the buttons.
    expect(drawn.title).toBeUndefined();
    expect(drawn.body).toBeUndefined();
    expect(drawn.priority).toBe("high");
    expect(drawn.data.draw).toEqual({
      body: "Your hostel asks at 20:00.",
      categoryId: "night-status",
      channelId: "default_v2",
      title: "Are you in the hostel tonight?",
    });
    expect(drawn.data.night).toBe("2026-09-14");
    // Each phone carries only its own resident's answer token.
    expect(drawn.data.answerToken).toBe("one");
    expect(oldBuild.data.answerToken).toBe("two");
    expect(iphone.data.answerToken).toBe("two");

    // A build that cannot draw it would show nothing, so it keeps the old message.
    expect(oldBuild.title).toBe("Are you in the hostel tonight?");
    expect(oldBuild.categoryId).toBe("night-status");
    // APNs draws the buttons itself.
    expect(iphone.title).toBe("Are you in the hostel tonight?");
    expect(iphone.categoryId).toBe("night-status");
    expect(iphone.data.draw).toBeUndefined();
  });
});

describe("deepLinkForNotification", () => {
  it("prefers an explicit actionUrl over the category default", () => {
    expect(
      deepLinkForNotification({ actionUrl: "/(admin)/inquiries/9", category: "PAYMENT" }),
    ).toBe("/(admin)/inquiries/9");
  });

  it("ignores an actionUrl that is not an in-app path", () => {
    // An absolute URL here would be an open redirect handed straight to the
    // router; fall back to the category route instead.
    expect(
      deepLinkForNotification({ actionUrl: "https://evil.example", category: "FOOD" }),
    ).toBe("/(resident)/food");
    // Protocol-relative — looks local, resolves off-origin.
    expect(
      deepLinkForNotification({ actionUrl: "//evil.example", category: "FOOD" }),
    ).toBe("/(resident)/food");
  });

  it("opens the specific record when the payload identifies one", () => {
    expect(
      deepLinkForNotification({ category: "COMPLAINT", data: { complaintId: "c-1" } }),
    ).toBe("/(resident)/more/complaints/c-1");
    expect(deepLinkForNotification({ category: "COMPLAINT" })).toBe(
      "/(resident)/more/complaints",
    );
  });

  it("sends the office's copy of a food announcement to the admin screen", () => {
    // Same category, two audiences. `(resident)` is a route group a warden's
    // account cannot open, so the FOOD default would land them nowhere.
    expect(
      deepLinkForNotification({ category: "FOOD", data: { audience: "STAFF" } }),
    ).toBe("/(admin)/today");
    expect(deepLinkForNotification({ category: "FOOD", data: { mealType: "LUNCH" } })).toBe(
      "/(resident)/food",
    );
  });

  it("opens the admin app's Billing screen for a plan payment reminder", () => {
    // The row's actionUrl is the website billing page, which is not an app route.
    expect(
      deepLinkForNotification({
        actionUrl: "/rupa-hostel/admin/billing",
        category: "PAYMENT",
        data: { hostelSlug: "rupa-hostel", type: "PLAN_DUE" },
      }),
    ).toBe("/manage/billing");
    // The marker only counts on a PAYMENT row.
    expect(deepLinkForNotification({ category: "FOOD", data: { type: "PLAN_DUE" } })).toBe(
      "/(resident)/food",
    );
  });

  it("routes store pushes to mobile store paths", () => {
    expect(
      deepLinkForNotification({
        actionUrl: "/platform/store/orders",
        category: "STORE_ORDER",
        data: { orderId: "order-1" },
      }),
    ).toBe("/store/order/order-1");
  });

  it("falls back to the notification list for an unknown category", () => {
    expect(deepLinkForNotification({ category: "SOMETHING_NEW" })).toBe("/notifications");
  });
});
