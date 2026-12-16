import {
  getCachedSession,
  getCachedSessionUserId,
  resetSessionCacheForTests,
} from "./sessionCache";

const mockGetSession = jest.fn();
const mockOnAuthStateChange = jest.fn();

jest.mock("../supabaseClient", () => ({
  supabase: {
    auth: {
      _debug: false,
      getSession: () => mockGetSession(),
      onAuthStateChange(this: { _debug?: boolean }, cb: unknown) {
        // Replica GoTrueClient: si se extrae el método, `this` es undefined.
        void this._debug;
        mockOnAuthStateChange(cb);
        return { data: { subscription: { unsubscribe: jest.fn() } } };
      },
    },
  },
}));

describe("sessionCache", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetSessionCacheForTests();
    mockGetSession.mockResolvedValue({
      data: { session: { user: { id: "org-1" } } },
    });
  });

  it("deduplica getSession concurrentes y reutiliza caché", async () => {
    const [a, b] = await Promise.all([getCachedSession(), getCachedSession()]);
    expect(a?.user?.id).toBe("org-1");
    expect(b?.user?.id).toBe("org-1");
    expect(mockGetSession).toHaveBeenCalledTimes(1);

    await expect(getCachedSessionUserId()).resolves.toBe("org-1");
    expect(mockGetSession).toHaveBeenCalledTimes(1);
  });

  it("enlaza onAuthStateChange al cliente auth (no extrae el método)", async () => {
    await expect(getCachedSession()).resolves.toMatchObject({
      user: { id: "org-1" },
    });
    expect(mockOnAuthStateChange).toHaveBeenCalledTimes(1);
  });
});
