import {
  fetchMembershipTiers,
  matchesMembershipFilter,
  membershipSegmentCsv,
  tierOf,
} from "./membershipSegment";
import { request } from "../../components/wallet/client";

jest.mock("../../components/wallet/client", () => ({ request: jest.fn() }));
const mockedRequest = request as jest.MockedFunction<typeof request>;

test("BLACK manda sobre la tarjeta; ESSENTIAL exige credencial activa", () => {
  expect(tierOf({ plan: "BLACK", card: false })).toBe("BLACK");
  expect(tierOf({ plan: "ID", card: true })).toBe("ESSENTIAL");
  expect(tierOf({ plan: "ID", card: false })).toBe("NONE");
  expect(tierOf(undefined)).toBe("NONE");
});

test("filtros rápidos", () => {
  expect(matchesMembershipFilter("BLACK", "all")).toBe(true);
  expect(matchesMembershipFilter("BLACK", "NO_BLACK")).toBe(false);
  expect(matchesMembershipFilter("NONE", "NO_BLACK")).toBe(true);
  expect(matchesMembershipFilter("ESSENTIAL", "ESSENTIAL")).toBe(true);
  expect(matchesMembershipFilter("NONE", "ESSENTIAL")).toBe(false);
});

test("CSV solo con Riviera ID y plan", () => {
  expect(
    membershipSegmentCsv([
      { rivieraId: "RIV-00000001", tier: "BLACK" },
      { rivieraId: "RIV-00000002", tier: "NONE" },
    ])
  ).toBe("riviera_id,membresia\nRIV-00000001,BLACK\nRIV-00000002,Sin tarjeta");
});

test("consulta por lotes de 500 sin duplicados", async () => {
  mockedRequest.mockImplementation(async (body) => {
    const rids = (body.input as { rids: string[] }).rids;
    return { members: { [rids[0]]: { plan: "BLACK", card: true } } } as never;
  });
  const rids = Array.from({ length: 501 }, (_, i) => "RIV-" + String(i).padStart(8, "0"));
  const out = await fetchMembershipTiers([...rids, rids[0], ""]);
  expect(mockedRequest).toHaveBeenCalledTimes(2);
  expect(mockedRequest.mock.calls[0][0]).toMatchObject({
    admin: true,
    action: "memberships",
    operation: "segment",
  });
  expect((mockedRequest.mock.calls[1][0].input as { rids: string[] }).rids).toEqual([rids[500]]);
  expect(out).toEqual({ [rids[0]]: "BLACK", [rids[500]]: "BLACK" });
});
