const { portraitAllowed } = require("./pilot");
const { check, data, profile, WalletError, hash } = require("./core");

async function processPass(db, id = null, provider = null, session = null) {
  const google = require("./google");
  const apple = require("./apple");
  const issue = !!id;
  const claimed = await data(
    db.rpc("wallet_claim", {
      p_id: id,
      p_provider: provider,
      p_session: session,
    }),
  );
  const job = Array.isArray(claimed) ? claimed[0] : claimed;
  if (!job?.lease) {
    check(!issue, 409, "busy");
    return null;
  }
  let result,
    fingerprint,
    terminal = false,
    failure;
  try {
    const modern=require("./membership").enabled()
    const native=require("./native")
    if(modern)check(native.ready(job.provider),503,"unavailable")
    const card = modern ? await native.compact(db,job.credential,job.provider) : await profile(
      db,
      job.credential,
      portraitAllowed(job.provider),
      true,
    );
    if (issue) check(card, 403, "inactive");
    if (!card) {
      const row = await data(
        db
          .from("wallet_credentials")
          .select("revoked_at")
          .eq("id", job.credential)
          .single(),
      );
      terminal = !!row.revoked_at;
    }
    const photoVersion = hash(card?.photo || "institutional");
    job.photoChanged = job.fingerprint?.split(":")[1] !== photoVersion;
    fingerprint = [
      modern && card ? "v5" : "v4",
      photoVersion,
      hash(JSON.stringify(card && { ...card, photo: undefined })),
    ...(modern && card ? [hash(card.qr)] : []),
    ].join(":");
    job.changed = job.fingerprint !== fingerprint;
    result =
      !issue &&
      !job.changed &&
      (modern || job.provider !== "google" || job.installed === true)
        ? { installed: job.installed }
        : job.provider === "apple"
          ? await apple.sync(db, job, card, issue)
          : await google.sync(job, card, issue);
  } catch (error) {
    failure =
      error instanceof WalletError
        ? error
        : new WalletError(502, job.provider + "_failure");
  }
  const accepted = await data(
    db.rpc("wallet_finish", {
      p_lease: job.lease,
      p_version: job.changed_at,
      p_hash: fingerprint || null,
      p_error: failure?.message || null,
      p_issue: issue,
      p_installed: result?.installed ?? null,
      p_terminal: terminal,
    }),
  );
  if (failure) throw failure;
  check(accepted, 409, "superseded");
  return result;
}

const fields =
  "id,riviera_id,created_at,activated_at,revoked_at,wallet_passes(provider,issued_at,synced_at,last_error,installed,next_sync),wallet_devices(count)";
function present(row) {
  const { wallet_devices: devices, wallet_passes: passes, ...credential } = row;
  return {
    ...credential,
    passes: passes.map((p) => ({
      ...p,
      installed:
        p.provider === "apple"
          ? devices?.[0]?.count > 0
            ? true
            : null
          : p.installed,
    })),
  };
}
async function authorizeAdmin(db, req) {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  check(token, 401, "unauthorized");
  const { user } = await db.auth.getUser(token).then(({ data }) => data);
  check(user?.id, 401, "unauthorized");
  const actor = await data(
    db
      .from("admin_users")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle(),
  );
  check(actor, 403, "forbidden");
  return user.id;
}
module.exports = { authorizeAdmin, fields, present, processPass };
