const { photoBytes } = require("./photo");
const { sign } = require("node:crypto");
const { brand, color, origin, check } = require("./core");
const endpoint = "https://walletobjects.googleapis.com/walletobjects/v1/";
const oauth = "https://oauth2.googleapis.com/token";
const localized = (value) => ({ defaultValue: { language: "es-MX", value } });

function configured() {
  return (
    /^\d+$/.test(process.env.GOOGLE_WALLET_ISSUER_ID || "") &&
    !!process.env.GOOGLE_WALLET_ACCOUNT_BASE64
  );
}
function jwt(payload, account) {
  const encode = (obj) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  const message =
    encode({ alg: "RS256", typ: "JWT", kid: account.private_key_id }) +
    "." +
    encode(payload);
  return (
    message +
    "." +
    sign("RSA-SHA256", Buffer.from(message), account.private_key).toString(
      "base64url",
    )
  );
}
const item = (id) => ({
  firstValue: {
    fields: [
      {
        fieldPath:
          "object." +
          (id === "portrait" ? "image" : "text") +
          "ModulesData['" +
          id +
          "']",
      },
    ],
  },
});
const classTemplateInfo = {
  cardTemplateOverride: {
    cardRowTemplateInfos: [
      ["count", "ranking"],
      ["category", "level"],
      ["stats", "portrait"],
    ].map(([a, b]) => ({
      twoItems: { startItem: item(a), endItem: item(b) },
    })),
  },
};
function visitSummary(card) {
  const quota = card.quota ?? (card.plan === "BLACK" ? 30 : 10);
  const used = card.used ?? Math.max(0, quota - card.visits);
  return (
    used +
    " / " +
    quota +
    " · " +
    (card.visits === 1 ? "Resta 1" : "Restan " + card.visits)
  );
}
function membershipFields(card) {
  const sports = card.sports;
  const stats = sports?.stats;
  const field = (id, header, body) => ({ id, header, body });
  return [
    field("count", "Check-ins del mes", visitSummary(card)),
    field(
      "ranking",
      card.plan === "BLACK" ? "Ranking nacional" : card.category,
      [card.ranking, sports?.points != null && sports.points + " pts"]
        .filter(Boolean)
        .join(" · "),
    ),
    field(
      "category",
      sports ? "Categoría" : "Membresía",
      sports?.category || card.plan,
    ),
    field(
      "level",
      sports?.level ? "Nivel" : "Check-in",
      sports?.level || "Recepción o GPS",
    ),
    field(
      "stats",
      stats ? "Partidos" : "Acceso",
      stats
        ? stats.matches + " · " + stats.wins + " victorias"
        : "Riviera Privileges web",
    ),
    ...(sports?.clubs.length
      ? [
          field(
            "clubs",
            "Ranking por club",
            sports.clubs.map((c) => c.name + " · #" + c.position).join("\n"),
          ),
        ]
      : []),
    ...(stats
      ? [
          field(
            "results",
            "Resultados",
            stats.wins +
              " victorias · " +
              stats.losses +
              " derrotas · " +
              (stats.matches - stats.wins - stats.losses) +
              " empates",
          ),
        ]
      : []),
    ...(card.validity ? [field("expiry", "Vigencia", card.validity)] : []),
    field(
      "visit",
      "Registrar visita",
      "Presenta tu QR en recepción o usa GPS en Riviera Privileges.",
    ),
  ];
}
function buildObject(id, classId, card, privateImageId) {
  const logo = {
    sourceUri: { uri: origin() + "/riviera-open-isotipo-white.png" },
    contentDescription: localized(brand),
  };
  check(!card?.photo || privateImageId, 502, "google_image");
  const imageModulesData =
    card?.plan && !card.photo
      ? []
      : [
          {
            id: "portrait",
            mainImage: card?.photo
              ? {
                  privateImageId,
                  contentDescription: localized("Foto del titular"),
                }
              : logo,
          },
        ];
  if (!card)
    return {
      state: "INACTIVE",
      header: localized("Credencial inactiva"),
      imageModulesData,
      textModulesData: [{ id: "status", header: "Estado", body: "Inactiva" }],
    };
  return {
    id,
    classId,
    state: "ACTIVE",
    hexBackgroundColor: card.plan === "ESSENTIAL" ? "#FFFFFF" : color,
    cardTitle: localized("RIVIERA " + (card.plan || "ID")),
    header: localized(card.name),
    subheader: localized(
      card.plan ? card.rid + " · Check-ins: " + visitSummary(card) : card.rid,
    ),
    logo: { ...logo, sourceUri: { uri: origin() + "/icon-512x512.png" } },
    imageModulesData,
    barcode: {
      type: "QR_CODE",
      value: card.qr,
      ...(card.plan
        ? { alternateText: "Identificación en recepción" }
        : {}),
    },
    textModulesData: card.plan
      ? membershipFields(card)
      : require("./fields").sports(card),
    linksModuleData: {
      uris: [
        ...(card.profileUrl?[{id:"ranking",uri:card.profileUrl,description:"Perfil oficial"}]:[]),
        {
          id: "profile",
          uri: card.url,
          description: card.plan ? "Realizar check-in" : "Perfil oficial",
        },
      ],
    },
  };
}
async function sync(job, card, issue, fetcher = fetch) {
  check(configured(), 503, "google_configuration");
  const account = JSON.parse(
    Buffer.from(process.env.GOOGLE_WALLET_ACCOUNT_BASE64, "base64").toString(),
  );
  const issuer = process.env.GOOGLE_WALLET_ISSUER_ID;
  const demo =
    process.env.NODE_ENV === "test" &&
    !process.env.VERCEL &&
    /^riviera_demo_[a-f0-9]+$/.test(process.env.WALLET_DEMO_CLASS || "");
  const classId =
      issuer + (demo ? "." + process.env.WALLET_DEMO_CLASS : ".riviera_id_v1"),
    id = issuer + ".ro_" + job.credential;
  const iat = Math.floor(Date.now() / 1000);
  const assertion = jwt(
    {
      iss: account.client_email,
      aud: oauth,
      iat,
      exp: iat + 3600,
      scope: "https://www.googleapis.com/auth/wallet_object.issuer",
    },
    account,
  );
  const auth = await fetcher(oauth, {
    method: "POST",
    signal: AbortSignal.timeout(6000),
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  check(auth.ok, 502, "google_auth");
  const { access_token: token } = await auth.json();
  check(token, 502, "google_auth");
  async function request(path, method = "GET", body) {
    const response = await fetcher(endpoint + path, {
      method,
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (method === "GET" && response.status === 404) return null;
    if (method === "POST" && response.status === 409)
      return request(path + "/" + body.id);
    check(response.ok, 502, "google_http_" + response.status);
    return response.json();
  }
  const path = "genericObject/" + id;
  let object = await request(path);
  if (
    !object ||
    job.changed ||
    object.state?.toUpperCase() !== (card ? "ACTIVE" : "INACTIVE")
  ) {
    let privateId;
    if (card) {
      const classPath = "genericClass/" + classId;
      let cls = await request(classPath);
      if (!cls && !demo) {
        cls = await request("genericClass", "POST", {
          id: classId,
          multipleDevicesAndHoldersAllowedStatus: "ONE_USER_ALL_DEVICES",
          classTemplateInfo,
        });
      } else if (
        !demo &&
        !JSON.stringify(
          cls.classTemplateInfo?.cardTemplateOverride
            ?.cardRowTemplateInfos?.[0] || {},
        ).includes("object.textModulesData['count']")
      ) {
        cls = await request(classPath, "PATCH", { classTemplateInfo });
      }
      check(cls?.id === classId, 502, "google_class");
      if (card.photo) {
        if (job.photoChanged === false)
          privateId = object?.imageModulesData?.find(
            (entry) => entry.id === "portrait",
          )?.mainImage?.privateImageId;
        if (!privateId) {
          const upload = await fetcher(
            "https://walletobjects.googleapis.com/upload/walletobjects/v1/privateContent/" +
              issuer +
              "/uploadPrivateImage",
            {
              method: "POST",
              headers: {
                Authorization: "Bearer " + token,
                "Content-Type": "image/jpeg",
              },
              redirect: "error",
              signal: AbortSignal.timeout(6000),
              body: photoBytes(card),
            },
          );
          check(upload.ok, 502, "google_image_" + upload.status);
          privateId = (await upload.json()).privateImageId;
          check(
            typeof privateId === "string" && privateId,
            502,
            "google_image",
          );
        }
      }
    }
    const payload = buildObject(id, classId, card, privateId);
    if (object) object = await request(path, "PATCH", payload);
    else if (card) object = await request("genericObject", "POST", payload);
  }
  check(!card || object?.id === id, 502, "google_object");
  const result = { installed: object?.hasUsers ?? null };
  if (issue && card) {
    const save = jwt(
      {
        iss: account.client_email,
        aud: "google",
        typ: "savetowallet",
        iat,
        exp: iat + 300,
        origins: [new URL(origin()).host],
        payload: { genericObjects: [{ id }] },
      },
      account,
    );
    result.link = "https://pay.google.com/gp/v/save/" + save;
  }
  return result;
}
module.exports = { sync, configured, buildObject };
