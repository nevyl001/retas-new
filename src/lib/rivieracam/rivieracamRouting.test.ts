import {
  pathRequiresUserSession,
  resolveAppViewFromPath,
} from "../appRouting";

describe("Riviera Cam routing", () => {
  it("expone /rivieracam como vista pública sin sesión admin", () => {
    expect(resolveAppViewFromPath("/rivieracam")).toBe("rivieracam");
    expect(resolveAppViewFromPath("/rivieracam/")).toBe("rivieracam");
    expect(pathRequiresUserSession("/rivieracam")).toBe(false);
  });

  it("no altera /login ni ranking público", () => {
    expect(resolveAppViewFromPath("/login")).toBe("login");
    expect(pathRequiresUserSession("/login")).toBe(false);
    expect(resolveAppViewFromPath("/ranking")).toBe("jugadores");
    expect(pathRequiresUserSession("/ranking")).toBe(false);
  });
});
