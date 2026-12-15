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
      getSession: () => mockGetSession(),
      onAuthStateChange: (cb: unknown) => {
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
});
