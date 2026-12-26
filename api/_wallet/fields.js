function sports(card) {
  if(card.plan)return [
    {id:"ranking",header:card.category,body:card.ranking},
    {id:"count",header:"Visitas disponibles",body:String(card.visits)},
    {id:"category",header:"Membresía",body:card.plan},
    {id:"level",header:"Check-in",body:"Presenta el QR en recepción o usa GPS en Riviera Privileges."},
    ...(card.validity?[{id:"expiry",header:"Vigencia",body:card.validity}]:[])
  ]
  const s = card.stats,
    clubs = card.clubs || [];
  const performance = s
    ? [
        s.matches + " partidos",
        s.wins + " victorias",
        s.rate != null ? s.rate + " %" : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  const list = clubs.map((c) =>
    [
      c.name,
      c.category?.replaceAll("_", " "),
      c.position ? "#" + c.position : "Sin clasificación",
      c.points != null ? c.points + " pts" : null,
      (c.events || 0) + " participaciones",
      (c.visits || 0) + " visitas",
    ]
      .filter(Boolean)
      .join(" · "),
  );

  return [
    [
      "ranking",
      "Ranking Global Riviera Open",
      [
        card.ranking || "Sin clasificación",
        card.points != null ? card.points + " pts" : null,
        "México",
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    ["category", "Categoría", card.category],
    ["level", "Nivel", card.level],
    ["stats", "Rendimiento", performance],
    ["count", "Visitas verificadas", String(card.visits || 0)],
    [
      "clubsTotal",
      "Clubes con participación",
      String(clubs.filter((c) => c.events).length),
    ],
    [
      "career",
      "OFFICIAL PLAYER CREDENTIAL",
      [
        "ONE ID. ONE COMMUNITY.",
        card.pointsUpdated
          ? "Puntos actualizados el " +
            new Date(card.pointsUpdated).toLocaleDateString("es-MX", {
              timeZone: "America/Mexico_City",
            })
          : null,
        s?.losses != null ? s.losses + " derrotas" : null,
        card.confidence != null ? "Fiabilidad " + card.confidence : null,
        card.formats &&
          [
            card.formats.events + " participaciones",
            card.formats.retas + " retas",
            card.formats.leagues + " ligas",
            card.formats.americans + " americanos",
            card.formats.tournaments + " torneos",
            card.formats.titles + " títulos de torneo",
          ].join(" · "),
      ]
        .filter(Boolean)
        .join("\n"),
    ],
    [
      "identity",
      "Identidad verificada",
      [card.branch, card.country].filter(Boolean).join(" · ") || "Riviera ID",
    ],
    [
      "clubs",
      "Mi trayectoria por club",
      list.slice(0, 6).join("\n") +
        (clubs.length > 6
          ? "\nVer perfil para consultar todos los clubes."
          : ""),
    ],

    [
      "community",
      "Cada partido cuenta.",
      "Tu carrera deportiva, siempre contigo. Mientras más juegues en Riviera Open, más oportunidades tendrás de acceder a premios y beneficios exclusivos.",
    ],
  ]
    .filter(([, , body]) => body)
    .map(([id, header, body]) => ({ id, header, body }));
}
module.exports = { sports };
