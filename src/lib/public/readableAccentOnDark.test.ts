import { clubAccentOnDark, readableAccentOnDark } from "./readableAccentOnDark";

it("conserva un acento que ya contrasta", () => {
  expect(readableAccentOnDark("#BFFF00")).toBe("#bfff00");
  expect(readableAccentOnDark("#fff")).toBe("#ffffff");
});

it("aclara acentos demasiado oscuros", () => {
  const out = readableAccentOnDark("#002B6B") as string;
  expect(out).not.toBe("#002b6b");
  expect(parseInt(out.slice(5, 7), 16)).toBeGreaterThan(parseInt(out.slice(1, 3), 16));
});

it("ignora valores inválidos", () => {
  expect(readableAccentOnDark("")).toBeNull();
  expect(readableAccentOnDark(undefined)).toBeNull();
  expect(readableAccentOnDark("rojo")).toBeNull();
});

it("usa el acento solo en clubes con upgrade", () => {
  const club = { brandingKey: "hack-padel", colors: { accent: "#BFFF00" } };
  expect(clubAccentOnDark(club, true)).toBe("#bfff00");
  expect(clubAccentOnDark(club, false)).toBeNull();
  expect(clubAccentOnDark({ ...club, brandingKey: "riviera" }, true)).toBeNull();
});
