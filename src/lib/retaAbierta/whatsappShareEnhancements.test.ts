import { buildRetaAbiertaWhatsAppMessage } from "./whatsappShareMessage";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const shareOg = require("../../../api/share-og");

describe("Convocatoria WhatsApp share & OG preview improvements", () => {
  const baseRetaDominguera = {
    name: "Reta Dominguera",
    scheduled_at: "2026-11-29T18:00:00+00:00",
    scheduled_until: "2026-11-29T20:00:00+00:00",
    duration_minutes: 120,
    location_label: "Padelito Warehouse",
    cancha_label: null,
    category_label: "5ta Fuerza",
    rama_label: "Varonil",
    capacity: 8,
    confirmed_count: 3,
    spots_left: 5,
    waitlist_count: 0,
    display_rating: true,
    mode_type: "reta" as const,
    tournament_format: "round_robin",
    costo: "300",
    premio: "Overgrips + Bebida",
    entries: [
      {
        id: "e1",
        status: "confirmed" as const,
        riviera_id: "RIV-00000107",
        nombre: "Zaid D",
        foto_url: null,
        rating: 2.93,
        categoria: "5ta_fuerza",
      },
      {
        id: "e2",
        status: "confirmed" as const,
        riviera_id: "RIV-00000011",
        nombre: "Nevyl",
        foto_url: null,
        rating: 3.56,
        categoria: "5ta_fuerza",
      },
      {
        id: "e3",
        status: "confirmed" as const,
        riviera_id: "RIV-00000008",
        nombre: "Axel A",
        foto_url: null,
        rating: 2.99,
        categoria: "5ta_fuerza",
      },
    ],
  };

  it("includes real event name, venue, live registered players, capacity in jugadores, and link", () => {
    const msg = buildRetaAbiertaWhatsAppMessage({
      dto: baseRetaDominguera,
      publicUrl: "https://appriviera.rivieraopen.com/s/ra-67142e8348",
      clubName: "Padelito Warehouse",
      productHeadline: "ROUND ROBIN",
    });

    expect(msg).toContain("*Reta Dominguera*");
    expect(msg).toContain("ROUND ROBIN · VARONIL");
    expect(msg).toContain("📍 Padelito Warehouse");
    expect(msg).toContain("⭕ *5 LUGARES DISPONIBLES* (3/8 jugadores)");
    expect(msg).toContain("https://appriviera.rivieraopen.com/s/ra-67142e8348");
    expect(msg).toContain("✓ Zaid D (2.93)");
    expect(msg).toContain("✓ Nevyl (3.56)");
    expect(msg).toContain("✓ Axel A (2.99)");
    expect(msg).toContain("4-");
    expect(msg).toContain("8-");
  });

  it("updates capacity and roster dynamically when adding and removing a registration", () => {
    const withAdded = {
      ...baseRetaDominguera,
      confirmed_count: 4,
      spots_left: 4,
      entries: [
        ...baseRetaDominguera.entries,
        {
          id: "e4",
          status: "confirmed" as const,
          riviera_id: "RIV-00000050",
          nombre: "Oswaldo M",
          foto_url: null,
          rating: 2.9,
          categoria: "6ta_fuerza",
        },
      ],
    };

    const msgAfterAdd = buildRetaAbiertaWhatsAppMessage({
      dto: withAdded,
      publicUrl: "https://appriviera.rivieraopen.com/s/ra-67142e8348",
      clubName: "Padelito Warehouse",
      productHeadline: "ROUND ROBIN",
    });
    expect(msgAfterAdd).toContain("⭕ *4 LUGARES DISPONIBLES* (4/8 jugadores)");
    expect(msgAfterAdd).toContain("✓ Oswaldo M (2.90)");
    expect(msgAfterAdd).not.toContain("\n4-");
    expect(msgAfterAdd).toContain("\n5-");

    const msgAfterRemove = buildRetaAbiertaWhatsAppMessage({
      dto: baseRetaDominguera,
      publicUrl: "https://appriviera.rivieraopen.com/s/ra-67142e8348",
      clubName: "Padelito Warehouse",
      productHeadline: "ROUND ROBIN",
    });
    expect(msgAfterRemove).toContain("⭕ *5 LUGARES DISPONIBLES* (3/8 jugadores)");
    expect(msgAfterRemove).not.toContain("Oswaldo M");
  });

  it("groups pairs together and expresses capacity in parejas for pairs registrations", () => {
    const msg = buildRetaAbiertaWhatsAppMessage({
      dto: {
        ...baseRetaDominguera,
        name: "Torneo Parejas Viernes",
        tournament_format: "parejas",
        capacity: 6,
        confirmed_count: 2,
        spots_left: 4,
        entries: [
          baseRetaDominguera.entries[0],
          baseRetaDominguera.entries[1],
        ],
      },
      publicUrl: "https://appriviera.rivieraopen.com/s/ra-parejas",
      clubName: "Padelito Warehouse",
    });

    expect(msg).toContain("*Torneo Parejas Viernes*");
    expect(msg).toContain("⭕ *4 PAREJAS DISPONIBLES* (2/6 parejas)");
    expect(msg).toContain("✓ Pareja 1: Zaid D (2.93) / Nevyl (3.56)");
  });

  it("builds live OG title and compact summary description in api/share-og.js", () => {
    const openMeta = shareOg.buildConvocatoriaOgMeta({
      ok: true,
      ...baseRetaDominguera,
    });
    expect(openMeta.title).toBe("Reta Dominguera");
    expect(openMeta.description).toBe(
      "Padelito Warehouse · 3/8 jugadores inscritos · 5 lugares disponibles"
    );

    const fullMeta = shareOg.buildConvocatoriaOgMeta({
      ok: true,
      ...baseRetaDominguera,
      confirmed_count: 8,
      spots_left: 0,
      waitlist_count: 2,
    });
    expect(fullMeta.title).toBe("Reta Dominguera");
    expect(fullMeta.description).toBe(
      "Padelito Warehouse · 8/8 jugadores inscritos · Cupo completo · 2 en espera"
    );

    const pairsMeta = shareOg.buildConvocatoriaOgMeta({
      ok: true,
      ...baseRetaDominguera,
      name: "Torneo Parejas",
      tournament_format: "parejas",
      capacity: 8,
      confirmed_count: 3,
      spots_left: 5,
    });
    expect(pairsMeta.title).toBe("Torneo Parejas");
    expect(pairsMeta.description).toBe(
      "Padelito Warehouse · 3/8 parejas inscritas · 5 parejas disponibles"
    );

    // spots_left stale no debe contradecir confirmed_count (bug WhatsApp 2 vs 3).
    const staleSpots = shareOg.buildConvocatoriaOgMeta({
      ok: true,
      ...baseRetaDominguera,
      confirmed_count: 3,
      spots_left: 6,
      entries: [
        { status: "confirmed" },
        { status: "confirmed" },
        { status: "confirmed" },
      ],
    });
    expect(staleSpots.description).toBe(
      "Padelito Warehouse · 3/8 jugadores inscritos · 5 lugares disponibles"
    );
  });

  it("uses synchronized Option 2 fallback metadata in api/share-og.js without emojis or Wallet claims", async () => {
    const expectedTitle = "Riviera Open — Tu Riviera ID";
    const expectedDescription =
      "Elevando el nivel del pádel. Tu identidad deportiva, ranking, check-ins y privilegios en un solo lugar.";

    expect(shareOg.buildConvocatoriaOgMeta(null)).toEqual({
      title: expectedTitle,
      description: expectedDescription,
    });
    expect(shareOg.buildConvocatoriaOgMeta({ ok: false })).toEqual({
      title: expectedTitle,
      description: expectedDescription,
    });

    const prevUrl = process.env.REACT_APP_SUPABASE_URL;
    const prevKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
    delete process.env.REACT_APP_SUPABASE_URL;
    delete process.env.REACT_APP_SUPABASE_ANON_KEY;

    let body = "";
    const headers: Record<string, string> = {};
    const res = {
      statusCode: 0,
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
      end(chunk: string) {
        body = chunk;
      },
    };

    try {
      await shareOg(
        {
          query: { slug: "ra-demo" },
          headers: { host: "appriviera.rivieraopen.com" },
        },
        res
      );
    } finally {
      if (prevUrl !== undefined) process.env.REACT_APP_SUPABASE_URL = prevUrl;
      if (prevKey !== undefined) process.env.REACT_APP_SUPABASE_ANON_KEY = prevKey;
    }

    expect(res.statusCode).toBe(200);
    expect(headers["content-type"]).toContain("text/html");
    expect(body).toContain(`<title>${expectedTitle}</title>`);
    expect(body).toContain(`name="description" content="${expectedDescription}"`);
    expect(body).toContain(`property="og:title" content="${expectedTitle}"`);
    expect(body).toContain(`property="og:description" content="${expectedDescription}"`);
    expect(body).toContain(`name="twitter:title" content="${expectedTitle}"`);
    expect(body).toContain(`name="twitter:description" content="${expectedDescription}"`);
    expect(body).not.toMatch(/og:image/);
    expect(body).not.toMatch(/Apple Wallet|Google Wallet/i);
  });
});
