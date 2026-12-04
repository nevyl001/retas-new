import { shouldSilentSameUserAuthRefresh } from "./sessionAuthRefresh";

describe("shouldSilentSameUserAuthRefresh", () => {
  const uid = "user-a";

  it("silencia TOKEN_REFRESHED del mismo usuario (vuelta de pestaña)", () => {
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "TOKEN_REFRESHED",
        previousUserId: uid,
        nextUserId: uid,
        reason: "session-restore",
      })
    ).toBe(true);
  });

  it("silencia USER_UPDATED del mismo usuario", () => {
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "USER_UPDATED",
        previousUserId: uid,
        nextUserId: uid,
        reason: "session-restore",
      })
    ).toBe(true);
  });

  it("silencia SIGNED_IN espurio del mismo usuario con reason restore", () => {
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "SIGNED_IN",
        previousUserId: uid,
        nextUserId: uid,
        reason: "session-restore",
      })
    ).toBe(true);
  });

  it("no silencia login real (sin usuario previo)", () => {
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "SIGNED_IN",
        previousUserId: null,
        nextUserId: uid,
        reason: "session-login",
      })
    ).toBe(false);
  });

  it("no silencia cambio de usuario", () => {
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "SIGNED_IN",
        previousUserId: "user-a",
        nextUserId: "user-b",
        reason: "user-change",
      })
    ).toBe(false);
  });

  it("no silencia SIGNED_OUT ni init", () => {
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "SIGNED_OUT",
        previousUserId: uid,
        nextUserId: uid,
        reason: "session-restore",
      })
    ).toBe(false);
    expect(
      shouldSilentSameUserAuthRefresh({
        event: "init",
        previousUserId: uid,
        nextUserId: uid,
        reason: "session-restore",
      })
    ).toBe(false);
  });
});
