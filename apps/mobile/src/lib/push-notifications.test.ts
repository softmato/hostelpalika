import { beforeEach, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ calls: [] as string[], granted: true, kept: new Map<string, string>(), offline: false }));

const send = async (method: string, token: string) => {
  phone.calls.push(`${method} ${token}`);
  if (phone.offline) throw new Error("Network Error");
};

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => phone.kept.get(key) ?? null,
    removeItem: async (key: string) => void phone.kept.delete(key),
    setItem: async (key: string, value: string) => void phone.kept.set(key, value),
  },
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: null } }));
vi.mock("expo-device", () => ({ isDevice: true, modelName: "A15" }));
vi.mock("expo-notifications", () => ({
  getExpoPushTokenAsync: async () => ({ data: "ExponentPushToken[a]" }),
  getPermissionsAsync: async () => ({ canAskAgain: true, granted: phone.granted }),
  setNotificationHandler: () => undefined,
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@/constants/theme", () => ({ palette: { light: {} } }));
vi.mock("@/lib/api", () => ({
  api: {
    delete: (_path: string, { data }: { data: { token: string } }) => send("DELETE", data.token),
    post: (_path: string, { token }: { token: string }) => send("POST", token),
  },
  API_BASE_URL: "https://portal.wow.test",
}));
vi.mock("@/lib/drawn-push", () => ({ APP_DRAWS_CATEGORY_PUSHES: "draws-category-pushes" }));
vi.mock("@/lib/night-prompt-native", () => ({ configureNativeNightPrompt: () => undefined }));
vi.mock("@/lib/night-status-notification", () => ({ registerNightStatusCategory: async () => undefined }));
vi.mock("@/lib/notification-sound", () => ({ claimNotificationDisplay: vi.fn(), claimNotificationSound: vi.fn() }));
vi.mock("@/lib/upload-notification", () => ({ UPLOAD_NOTIFICATION_TYPE: "upload" }));

/** The app as it is after a restart: nothing in memory. */
const open = async () => {
  vi.resetModules();
  phone.calls = [];
  return (await import("@/lib/push-notifications")).registerPushToken();
};

beforeEach(() => {
  Object.assign(phone, { granted: true, offline: false });
  phone.kept.clear();
});

it("tells the server once notifications were turned off, also after a restart", async () => {
  await open();
  expect(phone.calls).toEqual(["POST ExponentPushToken[a]"]);

  Object.assign(phone, { granted: false, offline: true });
  expect(await open()).toMatchObject({ permission: "denied", registered: false });
  expect(phone.calls).toEqual(["DELETE ExponentPushToken[a]"]);

  phone.offline = false; // the server did not hear it, so it is said again
  await open();
  expect(phone.calls).toEqual(["DELETE ExponentPushToken[a]"]);

  await open(); // and then never again
  expect(phone.calls).toEqual([]);
});

it("says nothing for a phone that never registered", async () => {
  phone.granted = false;
  await open();
  expect(phone.calls).toEqual([]);
});
