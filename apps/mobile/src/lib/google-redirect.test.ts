import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { leaveForGoogle, takeGoogleReturn } from "../../web/google-redirect";

/** An unsigned stand-in: only the nonce is read here, the server checks the rest. */
const tokenWith = (nonce: string) => `h.${Buffer.from(JSON.stringify({ nonce })).toString("base64url")}.s`;

let asked: URLSearchParams;
const page = { assign: vi.fn(), hash: "", origin: "https://hostelpalika.com", search: "" };
const replaceState = vi.fn();

beforeEach(() => {
  const values = new Map<string, string>();

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem: (key: string, value: string) => values.set(key, value),
  });
  Object.assign(page, { hash: "", search: "" });
  page.assign.mockReset().mockImplementation((url: string) => {
    asked = new URL(url).searchParams;
  });
  replaceState.mockReset();
  vi.stubGlobal("location", page);
  vi.stubGlobal("history", { replaceState });
});
afterEach(() => vi.unstubAllGlobals());

function comeBack(idToken = tokenWith(asked.get("nonce")!), state = asked.get("state")!) {
  page.hash = `#${new URLSearchParams({ id_token: idToken, state })}`;
}

describe("Google by redirect", () => {
  it("is nothing on an ordinary open", () => {
    expect(takeGoogleReturn()).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("leaves an answer meant for a client's address alone", () => {
    page.hash = "#state=move%3Aapp%3Aportal.wow.com&id_token=h.e30.s";
    expect(takeGoogleReturn()).toBeNull();
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("asks for an id token for the web client, back to the app", () => {
    leaveForGoogle("web-client");
    expect(Object.fromEntries(asked)).toMatchObject({
      client_id: "web-client",
      prompt: "select_account",
      redirect_uri: "https://hostelpalika.com/app",
      response_type: "id_token",
    });
  });

  it("hands the token over once and clears it from the address", () => {
    leaveForGoogle("web-client");
    comeBack();
    expect(takeGoogleReturn()).toMatchObject({ next: null, ok: true });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/app");
    // The same address again (a reload, a copied link) is refused.
    expect(takeGoogleReturn()).toEqual({ cancelled: false, ok: false });
  });

  it("returns to a join link, and to nowhere else", () => {
    page.search = "?next=/join/abc";
    leaveForGoogle("web-client");
    comeBack();
    expect(takeGoogleReturn()).toMatchObject({ next: "/join/abc", ok: true });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/app/join/abc");

    page.search = "?next=https://evil.example";
    leaveForGoogle("web-client");
    comeBack();
    expect(takeGoogleReturn()).toMatchObject({ next: null, ok: true });
  });

  it("refuses an answer this app did not ask for", () => {
    page.hash = `#${new URLSearchParams({ id_token: tokenWith("x"), state: "y" })}`;
    expect(takeGoogleReturn()).toEqual({ cancelled: false, ok: false });

    leaveForGoogle("web-client");
    comeBack(tokenWith("someone else's"));
    expect(takeGoogleReturn()).toEqual({ cancelled: false, ok: false });

    leaveForGoogle("web-client");
    comeBack(undefined, "wrong");
    expect(takeGoogleReturn()).toEqual({ cancelled: false, ok: false });
  });

  it("stays quiet when they back out on Google's page", () => {
    leaveForGoogle("web-client");
    page.hash = `#${new URLSearchParams({ error: "access_denied", state: asked.get("state")! })}`;
    expect(takeGoogleReturn()).toEqual({ cancelled: true, ok: false });
  });
});
