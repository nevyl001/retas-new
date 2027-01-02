require("./_wallet/configuration").checkConfiguration(process.env);
const { admitted, portraitAllowed, publicCard } = require("./_wallet/pilot");
const { parseCookies } = require("./rivieracam/_lib/cookies");
const {
  uuid,
  rid,
  check,
  data,
  hash,
  random,
  profile,
  verifyQr,
} = require("./_wallet/core");
const { handler, browser, limit, sendPass } = require("./_wallet/http");
const {
  fields,
  present,
  authorizeAdmin,
  processPass,
} = require("./_wallet/service");
const membership = require("./_wallet/membership");

const cookie = "__Host-riviera-wallet";
function setSession(res, token) {
  res.setHeader(
    "Set-Cookie",
    cookie +
      "=" +
      token +
      "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
      (token ? 2592000 : 0),
  );
}
async function messages(db,req,res,actor,session){
 const {operation,input={},rivieraId}=req.body
 check(membership.enabled()&&process.env.RIVIERA_NOTICES==="true"&&process.env.REACT_APP_CARD_MESSAGES==="true",404)
 check(actor?["manage","create","stop"].includes(operation):session&&["read","dismiss","preferences"].includes(operation),403)
 const result=await data(db.rpc("card_messages",{actor_id:actor,sess:session,rid:actor?null:rivieraId,op:operation,x:input}))
 return res.json(result)
}
async function admin(db, req, res) {
  const actor = await authorizeAdmin(db, req);
  if (membership.enabled()) check(process.env.RIVIERA_MASTER === "true", 403);
  if(req.body.action==="messages")return messages(db,req,res,actor,null)
  if (req.body.action === "pilot") {
    const { operation, rivieraId, enabled } = req.body;
    check(
      require("./_wallet/pilot").productionPilot() &&
        ["read", "switch", "player"].includes(operation),
      403,
    );
    check(operation === "read" || typeof enabled === "boolean");
    if (publicCard()) check(operation !== "player", 403);
    if (operation === "player")
      check(typeof rivieraId === "string" && rid.test(rivieraId));
    const pilot = await data(
      db.rpc("membership_pilot", {
        p_actor: actor,
        p_op: operation,
        p_rid: operation === "player" ? rivieraId : null,
        p_enabled: enabled ?? null,
      }),
    );
    const audit = await data(
      db
        .from("wallet_network_audit")
        .select("at,operation,actor,details")
        .in("operation", ["pilot_player", "pilot_switch"])
        .order("id", { ascending: false })
        .limit(20),
    );
    return res.json({ ...pilot, audit });
  }
  if (req.body.action === "privileges") {
    check(["pilot","on"].includes(process.env.WALLET_MODE),503);
    return res.json(await require("./_wallet/privileges").privileges(db,req.body,actor,null));
  }
  if (req.body.action === "memberships") {
    check(["pilot", "on"].includes(process.env.WALLET_MODE), 503);
    return res.json(await membership.commercial(db, actor, req.body));
  }
  const { action, id, rivieraId, offset = 0 } = req.body;
  if (action === "list") {
    check(Number.isSafeInteger(offset) && offset >= 0);
    let q = db
      .from("wallet_credentials")
      .select(
        membership.enabled()
          ? "id,riviera_id,created_at,activated_at,revoked_at,selected_at"
          : fields,
      )
      .order("created_at", { ascending: false });
    if (rivieraId) {
      check(rid.test(rivieraId));
      q = q.eq("riviera_id", rivieraId);
    }
    const rows = await data(q.range(offset, offset + 24));
    return res.json({ rows: membership.enabled() ? rows : rows.map(present) });
  }
  if (action === "contacts") {
    check(Number.isSafeInteger(offset) && offset >= 0);
    const rows = await data(
      db
        .from("riviera_official_player_identity")
        .select("riviera_id,canonical_riviera_jugador_id")
        .not("riviera_id", "is", null)
        .order("riviera_id")
        .range(offset, offset + 24),
    );
    const players = await data(
      db
        .from("riviera_jugadores")
        .select("id,nombre,email,telefono")
        .in(
          "id",
          rows.map((r) => r.canonical_riviera_jugador_id),
        )
        .eq("estado", "activo"),
    );
    return res.json({
      rows: rows.map((r) => {
        const p = players.find((x) => x.id === r.canonical_riviera_jugador_id);
        return {
          rid: r.riviera_id,
          name: p?.nombre,
          email: !!p?.email?.trim(),
          phone: !!p?.telefono?.trim(),
        };
      }),
    });
  }
  if (action === "verify") {
    const cid = membership.enabled()
      ? (await membership.readToken(db, req.body.qr)).credential
      : verifyQr(req.body.qr);
    const card = await profile(db, cid);
    check(card, 403, "inactive");
    await data(
      db.rpc("membership_manage", {
        p_actor: actor,
        p_op: "verify",

        p_id: cid,
      }),
    );
    return res.json({ name: card.name, rid: card.rid });
  }
  if (action === "lookup") {
    check(rid.test(rivieraId));
    const identity = await data(
      db
        .from("riviera_official_player_identity")
        .select("canonical_riviera_jugador_id")
        .eq("riviera_id", rivieraId)
        .maybeSingle(),
    );
    check(identity, 404, "missing");
    const player = await data(
      db
        .from("riviera_jugadores")
        .select("id,nombre,email,telefono")
        .eq("id", identity.canonical_riviera_jugador_id)
        .eq("estado", "activo")
        .maybeSingle(),
    );
    check(player, 404, "missing");
    return res.json({
      id: player.id,
      nombre: player.nombre,
      email: !!player.email?.trim(),
      phone: !!player.telefono?.trim(),
    });
  }
  check(uuid.test(id));
  if (action === "completeContact") {
    check(
      req.body.verified === true &&
        rid.test(rivieraId) &&
        admitted(rivieraId) &&
        ["pilot", "on"].includes(process.env.WALLET_MODE),
      403,
    );
    const fields = require("./_wallet/otp").normalize(
      req.body.email,
      req.body.phone,
    );
    check(
      await data(
        db.rpc("wallet_complete_contact", {
          p_actor: actor,
          p_profile: id,
          p_rid: rivieraId,
          ...fields,
        }),
      ),
      403,
    );
    return res.json({ ok: true });
  }
  if (action === "history") {
    const events = await data(
      db
        .from("wallet_audit")
        .select("at,operation,provider,error_code,actor")
        .eq("credential", id)
        .order("at", { ascending: false })
        .limit(50),
    );
    return res.json({ events });
  }
  check(["authorize", "revoke"].includes(action));
  let reference;
  if (action === "authorize") {
    check(!publicCard(), 403);
    check(
      ["pilot", "on"].includes(process.env.WALLET_MODE) &&
        rid.test(rivieraId) &&
        req.body.verified === true,
    );
    check(admitted(rivieraId), 403, "not_invited");
    check(req.body.phoneVerified === true, 403, "phone_required");
    reference = req.body.reference;
    check(typeof reference === "string" && /^[a-f0-9]{64}$/.test(reference));
    check(
      await data(
        db.rpc("wallet_supervise", {
          p_actor: actor,
          p_rid: rivieraId,
          p_id: id,
          p_reference: reference,
        }),
      ),
      403,
      "pending",
    );
    return res.json({ ok: true });
  }
  await data(
    db.rpc("membership_manage", {
      p_actor: actor,
      p_op: action,

      p_id: id,
    }),
  );
  return res.json({ ok: true });
}

async function readPlayerBasics(db, profileId) {
  if (!profileId || typeof db?.from !== "function") return null;
  try {
    const { data: row, error } = await db
      .from("riviera_jugadores")
      .select("en_cancha,rating,edad")
      .eq("id", profileId)
      .eq("estado", "activo")
      .maybeSingle();
    if (error || !row) return null;
    const rawPos =
      typeof row.en_cancha === "string"
        ? row.en_cancha.trim().toLowerCase()
        : "";
    const courtPosition =
      rawPos === "reves" ? "Revés" : rawPos === "drive" ? "Drive" : null;
    const ratingNum =
      row.rating != null && Number.isFinite(Number(row.rating))
        ? Number(Number(row.rating).toFixed(2))
        : null;
    const ageNum =
      row.edad != null &&
      Number.isFinite(Number(row.edad)) &&
      Number(row.edad) > 0
        ? Math.trunc(Number(row.edad))
        : null;
    return {
      ...(courtPosition ? { courtPosition } : {}),
      ...(ratingNum != null ? { rating: ratingNum } : {}),
      ...(ageNum != null ? { age: ageNum } : {}),
    };
  } catch {
    return null;
  }
}

const { readCycleCheckins } = require("./_wallet/cycleCheckins");

const credentialSelect =
  "id,riviera_id,created_at,activated_at,revoked_at,selected_at,session_until,verified_profile,official_player_key";

const web = handler(async (req, res, db) => {
  if (req.method === "POST" && req.body?.action === "worker") {
    const passes = membership.legacy() || Object.values(require("./_wallet/native").available()).some(Boolean);
    const sports = membership.enabled() && require("./_wallet/enrollments").enabled();
    check(passes || sports, 404);
    await require("./_wallet/worker").authorizeWorker(db, req.headers.authorization);
    // Acotar cada invocación. Las instancias pueden trabajar en paralelo.
    const jobs = await Promise.allSettled([
      ...(passes ? Array.from({ length: 4 }, () => processPass(db)) : []),
      ...(sports ? [require("./_wallet/inbox").dispatchEnrollments(db)] : []),
    ]);
    const failed = jobs.filter((j) => j.status === "rejected").length;
    const processed = jobs.reduce((count, job) => {
      if (job.status !== "fulfilled" || !job.value) return count;
      return count + (Array.isArray(job.value) ? job.value.length : 1);
    }, 0);
    return res.status(failed ? 503 : 200).json({ failed, processed });
  }
  browser(req);
  check(membership.enabled() || membership.legacy(), 404);
  const { action, rivieraId, provider } = req.body || {};
  await limit(
    db,
    req,
    action === "activate" ? "activation" : "browser",
    action === "activate" ? 10 : 90,
  );
  if (action === "network") {
    check(membership.enabled(), 404);
    check(
      ["pilot", "on"].includes(process.env.WALLET_MODE),
      503,
      "maintenance",
    );
    return require("./_wallet/network").network(db, req, res);
  }
  if (req.body?.admin === true) return admin(db, req, res);
  check(["pilot", "on"].includes(process.env.WALLET_MODE), 503, "maintenance");
  if (action === "authenticity") {
    const id = membership.enabled()
      ? (await membership.readToken(db, req.body.qr)).credential
      : verifyQr(req.body.qr);
    const card = await profile(db, id);
    check(card, 403, "inactive");
    return res.json({ active: true, url: card.url });
  }
  if (action === "session") {
    check(req.headers.origin === require("./_wallet/core").origin(), 403, "origin");
    const sessionToken = parseCookies(req)[cookie];
    if (!sessionToken) return res.json({ active: false });
    const owner = await data(
      db
        .from("wallet_credentials")
        .select("riviera_id")
        .eq("session_hash", hash(sessionToken))
        .gt("session_until", new Date().toISOString())
        .is("revoked_at", null)
        .maybeSingle(),
    );
    const ownerId = owner?.riviera_id;
    return res.json(
      typeof ownerId === "string" && rid.test(ownerId) && admitted(ownerId)
        ? { active: true, rivieraId: ownerId }
        : { active: false },
    );
  }
  // El cierre global solo conoce la cookie HttpOnly. Nunca elige al titular por ID.
  if (action === "logout") {
    const sessionToken = parseCookies(req)[cookie];
    check(sessionToken, 401, "session");
    await data(db.rpc("wallet_logout", { p_session: hash(sessionToken) }));
    setSession(res, "");
    return res.json({ ok: true });
  }
  check(typeof rivieraId === "string" && rid.test(rivieraId));
  if (action === "sendOtp" || action === "confirmOtp") {
    await limit(db, req, "otp", 8);
    return require("./_wallet/otp").otp(db, req, res, setSession);
  }
  check(admitted(rivieraId), 403, "not_invited");
  if (action === "status") {
    let active = false;
    if (publicCard()) {
      active = (await data(db.rpc("card_status", { p_rid: rivieraId }))) === true;
    } else {
      check(membership.enabled(), 404);
      const row = await data(
        db
          .from("wallet_credentials")
          .select("activated_at,selected_at")
          .eq("riviera_id", rivieraId)
          .is("revoked_at", null)
          .maybeSingle(),
      );
      active = !!(row?.activated_at && row.selected_at);
    }
    if (req.headers.origin !== require("./_wallet/core").origin()) {
      return res.json({ active });
    }
    const statusToken = parseCookies(req)[cookie];
    let hasSession = false;
    if (statusToken) {
      const sessRow = await data(
        db
          .from("wallet_credentials")
          .select("id")
          .eq("riviera_id", rivieraId)
          .eq("session_hash", hash(statusToken))
          .gt("session_until", new Date().toISOString())
          .is("revoked_at", null)
          .maybeSingle(),
      );
      hasSession = !!sessRow;
    }
    return res.json({ active, hasSession });
  }
  const pairing = "__Host-wallet-pair";
  if (action === "activate") {
    check(!publicCard(), 403);
    const secret = parseCookies(req)[pairing];
    check(
      typeof secret === "string" && /^[\w-]{32}$/.test(secret),
      403,
      "invalid_code",
    );
    const session = random();
    const id = await data(
      db.rpc("wallet_activate", {
        p_rid: rivieraId,
        p_code: hash("pair:" + rivieraId + ":" + secret),
        p_session: hash(session),
      }),
    );
    check(id, 403, "invalid_code");
    setSession(res, session);
    return res.json({ ok: true });
  }
  if (action === "redeem") {
    check(membership.legacy(), 404);
    const mobile = random();
    check(
      typeof req.body.ticket === "string" &&
        /^[\w-]{32}$/.test(req.body.ticket),
    );
    check(
      await data(
        db.rpc("wallet_transfer", {
          p_rid: rivieraId,
          p_ticket: hash(req.body.ticket),
          p_session: hash(mobile),
          p_redeem: true,
        }),
      ),
      403,
      "expired",
    );
    setSession(res, mobile);
    return res.json({ ok: true });
  }
  const token = parseCookies(req)[cookie];
  check(token, 401, "session");
  const session = hash(token);
  const credential = await data(
    db
      .from("wallet_credentials")
      .select(membership.enabled() ? credentialSelect : fields)
      .eq("riviera_id", rivieraId)
      .eq("session_hash", session)
      .gt("session_until", new Date().toISOString())
      .is("revoked_at", null)
      .maybeSingle(),
  );
  check(credential, 401, "session");
  // Solo tarjeta web/PWA. Bloquear también clientes antiguos y la ruta legacy.
  check(action !== "issue", 503, "not_configured");
  if (action === "coaching") {
    check(membership.enabled() && credential.selected_at && credential.activated_at, 403, "inactive");
    check(process.env.RIVIERA_BLACK_COACHING === "true", 503, "maintenance");
    const records = await data(db.rpc("card_black_coaching", { p_session: session, p_rid: rivieraId }));
    check(Array.isArray(records), 403, "inactive");
    return res.json({ records });
  }
  if (action === "clubInbox") {
    check(membership.enabled() && credential.selected_at && credential.activated_at, 403);
    return res.json(await require("./_wallet/inbox").inbox(db, req.body, null, session, credential.id));
  }
  if (action === "clearVisitNotices") {
    check(uuid.test(req.body.visit) && credential.selected_at, 403);
    check(await data(db.rpc("wallet_clear_notices", {
      p_session: session, p_rid: rivieraId, p_visit: req.body.visit
    })),403);
    return res.json({ok:true});
  }
  if(action==="messages")return messages(db,req,res,null,session)
  if(action==="privileges"){
    check(credential.selected_at,403);
    return res.json(await require("./_wallet/privileges").privileges(db,req.body,null,session,credential.id));
  }
  if (action === "geo") {
    check(membership.enabled() && credential.selected_at, 403, "inactive");
    await limit(db, req, "geo:" + credential.id, 12);
    return res.json(
      await require("./_wallet/geo").locate(db, session, req.body),
    );
  }
  if (action === "visits")
    return res.json(
      await require("./_wallet/network").history(db, null, "player", session, {
        rid: rivieraId,
        offset:
          Number.isSafeInteger(req.body.offset) && req.body.offset >= 0
            ? req.body.offset
            : 0,
      }),
    );
  if (action === "mobile") {
    check(membership.legacy(), 404);
    const ticket = random();
    check(
      await data(
        db.rpc("wallet_transfer", {
          p_rid: rivieraId,
          p_ticket: hash(ticket),
          p_session: session,
          p_redeem: false,
        }),
      ),
      403,
    );
    return res.json({ ticket });
  }
  if (membership.enabled()) {
    if(action==="compact"||action==="issue"){
      const native=require("./_wallet/native")
      if(action==="issue"){
        check(["apple","google"].includes(provider))
        const current=await native.compact(db,credential.id)
        check(current?.card.rid===rivieraId,403,credential.selected_at?"inactive":"pending_confirmation")
        const access=native.walletAccess({state:current.state,credential,rid:rivieraId})
        check(!["inactive","pending_confirmation"].includes(access.status),403,access.status)
        check(native.ready(provider),503,"not_configured")
        const gate=native.canIssueNativeWallet({state:current.state,credential,rid:rivieraId})
        check(gate.ok,403,gate.reason)
        await limit(db,req,"native:"+credential.id,3)
        const issued=await processPass(db,credential.id,provider,session)
        return provider==="apple"?sendPass(res,issued.buffer):res.json({link:issued.link})
      }
      if (action === "compact" && credential.selected_at &&
          Date.parse(credential.session_until) < Date.now() + 7 * 86400000) {
        const renewed = await data(db.rpc("wallet_renew", {p_session: session, p_rid: rivieraId}));
        check(renewed, 401, "session");
        setSession(res, token);
      }
      if(!credential.selected_at)await membership.member(db,session,rivieraId,"view")
      const view=await native.compact(db,credential.id)
      check(view?.card.rid===rivieraId,403,"inactive")
      const basics=await readPlayerBasics(db,credential.verified_profile)
      const checkins=await readCycleCheckins(db, session, credential, view.state)
      const nativeWallet=native.walletAccess({state:view.state,credential,rid:rivieraId})
      const retaDiscount=require("./_wallet/benefits").evaluateSteppedRetaDiscount(view.state)
      return res.json({nativeWallet,native:nativeWallet.providers,state:{...view.state,coaching:view.state.plan==="BLACK"&&process.env.RIVIERA_BLACK_COACHING==="true",checkins,retaDiscount,payments:membership.payments(),whatsappBlack:publicCard(),notifications:process.env.RIVIERA_NOTICES==="true"},card:{...(basics||{}),...view.card,qr:undefined}})
    }
    if (action === "refreshQr") {
      check(credential.selected_at && credential.activated_at, 403);
      await limit(db, req, "qr:" + credential.id, 10);
      return res.json(membership.token(credential.id, session));
    }
    const state = await membership.member(db, session, rivieraId, action);
    const basic=await data(db.rpc("membership_card29",{p_session:session,p_rid:rivieraId}));
    check(basic && basic.rid===rivieraId,403);
    const {activity,...summary}=basic;
    if(state.plan!=="BLACK" && activity?.length) {
      const totals=require("./_wallet/stats.cjs").computePublicProfileStats(activity);
      summary.matches=totals.partidosGanados+totals.partidosPerdidos+totals.partidosEmpatados;
    }
    let card={...summary,url:process.env.WALLET_ORIGIN+"/ranking/jugador/"+rivieraId};
    const basics=await readPlayerBasics(db,credential.verified_profile);
    const checkins=await readCycleCheckins(db, session, credential, state);
    if(basics) card={...basics,...card};
    if(state.plan==="BLACK"){
      const full=await profile(db,credential.id,true);
      check(full && full.rid===rivieraId,403);
      card={...card,...full,matches:full.stats?.matches??card.matches,clubs:full.clubs.filter(c=>c.position!=null)};
    }
    return res.json({
      native: require("./_wallet/native").available(),
      state: {
        ...state,
        coaching: state.plan === "BLACK" && process.env.RIVIERA_BLACK_COACHING === "true",
        checkins,
        retaDiscount: require("./_wallet/benefits").evaluateSteppedRetaDiscount(state),
      },
      card: {
        ...card,
        qr: undefined,
      },
    });
  }
  check(membership.legacy(), 404);
  const google = require("./_wallet/google"),
    apple = require("./_wallet/apple");
  const available = {
    apple:
      process.env.WALLET_APPLE_ENABLED === "true" &&
      apple.configured() &&
      apple.assetsReady(),
    google: google.configured(),
  };
  if (action === "view") {
    const card = await profile(db, credential.id, true);
    check(card, 403, "inactive");
    return res.json({
      card,
      googlePortrait: portraitAllowed("google"),
      available,
      passes: present(credential).passes,
    });
  }
  check(action === "issue" && ["apple", "google"].includes(provider));
  check(available[provider], 503, "unavailable");
  const result = await processPass(db, credential.id, provider, session);
  return provider === "apple"
    ? sendPass(res, result.buffer)
    : res.json({ link: result.link });
});

// Vercel can expose the original path or the rewritten query. Both go through
// the PassKit handler, with its own authorization, never the player session.
module.exports = function wallet(req, res) {
  const url = new URL(req.url || "/api/wallet", "https://localhost");
  if (
    url.pathname.startsWith("/api/wallet-pass/v1/") ||
    req.query?.walletPath !== undefined ||
    url.searchParams.has("walletPath")
  ) {
    return require("./_wallet/passkit")(req, res);
  }
  const card = url.searchParams.get("manifest");
  if (req.method === "GET" && /^RIV-\d{8}$/.test(card || "")) {
    res.setHeader("Content-Type", "application/manifest+json");
    res.setHeader("Cache-Control", "private, no-store");
    return res.end(JSON.stringify({
      name: "Riviera Privileges", short_name: "Riviera Privileges", lang: "es-MX",
      id: "/mi-riviera-card/" + card, start_url: "/mi-riviera-card/" + card,
      scope: "/mi-riviera-card/", display: "standalone",
      theme_color: "#0B0B0E", background_color: "#0B0B0E",
      icons: [192, 512].map(n => ({ src: "/icon-" + n + "x" + n + ".png", sizes: n + "x" + n, type: "image/png" })),
    }));
  }
  return web(req, res);
};
