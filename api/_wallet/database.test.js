const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");
const { randomUUID } = require("node:crypto");

test("RLS, autorización, código único, concurrencia, cambio de estado y revocación", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const admin = randomUUID(),
    profile = randomUUID(),
    rid = "RIV-12345678";
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table admin_users(user_id uuid);
    create table riviera_jugadores(id uuid primary key, nombre text, categoria text,genero text,estado text,visible_publico boolean,suma_ranking boolean);
    create table riviera_official_player_identity(official_player_key uuid primary key, canonical_riviera_jugador_id uuid,riviera_id text);
    create function riviera_ranking_posicion_sitio_oficial_global(uuid,text,text) returns integer language sql as $$select 7$$;
    insert into admin_users values('${admin}');
    insert into riviera_jugadores values('${profile}','Titular','open','F','activo',true,true);
    insert into riviera_official_player_identity values(gen_random_uuid(),'${profile}','${rid}');
  `);
  const migration = fs.readFileSync(
    "supabase/migrations/0183_riviera_id_wallet.sql",
    "utf8",
  );
  const rollback = fs.readFileSync(
    "supabase/rollback-0183-riviera-id-wallet.sql",
    "utf8",
  );
  await db.exec(migration);
  await db.exec(rollback);
  await db.exec(migration);
  await db.exec(`
    alter table riviera_jugadores add column nivel text, add column foto_url text, add column organizador_id uuid;
    create table riviera_official_player_profile_link(riviera_jugador_id uuid,official_player_key uuid);
    create table coach_student_account_links(jugador_id uuid,auth_user_id uuid,is_active boolean);
  `);
  const photoMigration = fs.readFileSync(
    "supabase/migrations/0184_wallet_player_photo.sql",
    "utf8",
  );
  const photoRollback = fs.readFileSync(
    "supabase/rollback-0184-wallet-player-photo.sql",
    "utf8",
  );
  await db.exec(photoMigration);
  await db.exec(photoRollback);
  await db.exec(photoMigration);
  const audit = await db.exec(
    fs.readFileSync("scripts/wallet-catalog-review.sql", "utf8"),
  );
  const grants = audit[1].rows.filter(
    (r) => r.name.startsWith("wallet_") && r.rolname !== "service_role",
  );
  assert.equal(grants.length, 8);
  assert.ok(
    grants.every(
      (r) => r.rls && !r.writes && !r.structural && !r.reads_all_columns,
    ),
  );
  const functions = audit[3].rows.filter((r) =>
    r.signature.includes("wallet_"),
  );
  assert.equal(functions.length, 7);
  assert.ok(
    functions.every((r) => !r.anon_exec && !r.user_exec && r.service_exec),
  );
  const value = async (sql, args = []) =>
    (await db.query("select " + sql + " as v", args)).rows[0].v;
  await db.exec("set role authenticated");
  await assert.rejects(
    value("wallet_profile(gen_random_uuid())"),
    /permission denied/,
  );
  await assert.rejects(
    value("wallet_pass_profile(gen_random_uuid())"),
    /permission denied/,
  );
  await db.exec("set role anon");
  await assert.rejects(
    value("wallet_pass_profile(gen_random_uuid())"),
    /permission denied/,
  );
  await assert.rejects(
    db.query("select * from wallet_credentials"),
    /permission denied/,
  );
  await db.exec("set role service_role");
  const code = "c".repeat(64),
    session = "a".repeat(64);
  const manage = (actor, op, id) =>
    value("wallet_manage($1,$2,$3,$4,$5)", [actor, op, rid, id, code]);
  await assert.rejects(manage(randomUUID(), "authorize", profile), /forbidden/);
  await assert.rejects(manage(admin, "authorize", randomUUID()));
  const id = await manage(admin, "authorize", profile);
  await db.exec(
    "reset role; update wallet_credentials set code_until=now()-interval '1 second'; set role service_role",
  );
  assert.equal(
    await value("wallet_activate($1,$2,$3)", [rid, code, session]),
    null,
  );
  assert.equal(await manage(admin, "authorize", profile), id);
  const activate = (c) => value("wallet_activate($1,$2,$3)", [rid, c, session]);
  const read = () => value("wallet_profile($1)", [id]);
  assert.equal(await read(), null);
  assert.equal(await activate("bad"), null);
  assert.deepEqual(await Promise.all([activate(code), activate(code)]), [
    id,
    null,
  ]);
  assert.equal((await read()).rank, 7);
  const walletRead = () => value("wallet_pass_profile($1)", [id]);
  const url =
    "https://wallet.supabase.co/storage/v1/object/public/jugadores-avatars/" +
    admin +
    "/" +
    profile +
    ".jpg?v=1";
  const update = (sql) =>
    db.exec("reset role; " + sql + "; set role service_role");
  assert.equal((await walletRead()).photo, null);
  await update(
    `update riviera_jugadores set nivel='avanzado', organizador_id='${admin}', foto_url='${url}'`,
  );
  assert.equal((await walletRead()).photo, url);
  assert.equal((await walletRead()).level, "avanzado");
  await update("update riviera_jugadores set visible_publico=false");
  assert.equal((await walletRead()).photo, null);
  await update(
    "update riviera_jugadores set visible_publico=true, organizador_id=gen_random_uuid()",
  );
  assert.equal((await walletRead()).photo, null);
  await update(
    `insert into coach_student_account_links values('${profile}','${admin}',true)`,
  );
  assert.equal((await walletRead()).photo, url);
  const other = randomUUID();
  const propagated = url.replace(profile, other);
  await update(`insert into riviera_jugadores(id,organizador_id,estado,visible_publico) values('${other}','${admin}','activo',true);
    update riviera_jugadores set foto_url='${propagated}'`);
  assert.equal((await walletRead()).photo, null);
  await update(
    `insert into riviera_official_player_profile_link select '${other}',official_player_key from wallet_credentials`,
  );
  assert.equal((await walletRead()).photo, propagated);
  await update("update riviera_jugadores set foto_url=null");
  assert.equal((await walletRead()).photo, null);
  const claim = (s) => value("to_jsonb(wallet_claim($1,'apple',$2))", [id, s]);
  await assert.rejects(claim("bad"), /forbidden/);
  await update(
    "update wallet_credentials set session_until=now()-interval '1 second'",
  );
  await assert.rejects(claim(session), /forbidden/);
  const replacement = "b".repeat(64);
  await value("wallet_manage($1,'authorize',$2,$3,$4)", [
    admin,
    rid,
    profile,
    replacement,
  ]);
  assert.equal(await activate(code), null);
  assert.equal(await activate(replacement), id);
  await update(
    "update riviera_official_player_identity set canonical_riviera_jugador_id=gen_random_uuid()",
  );
  assert.equal(await read(), null);
  assert.equal(await walletRead(), null);
  await assert.rejects(manage(admin, "authorize", profile));
  await update(
    `update riviera_official_player_identity set canonical_riviera_jugador_id='${profile}'`,
  );
  assert.equal((await read()).rid, rid);
  await assert.rejects(manage(randomUUID(), "revoke", id), /forbidden/);
  const [job, second] = await Promise.all([claim(session), claim(session)]);
  assert.ok(job.lease);
  assert.equal(second, null);
  const finish = (row, error) =>
    value("wallet_finish($1,$2,'v1',$3,true,null,false)", [
      row.lease,
      row.changed_at,
      error,
    ]);
  assert.equal(await finish(job, "provider_error"), true);
  assert.equal(
    await value("(select attempts=1 and next_sync>now() from wallet_passes)"),
    true,
  );
  const retry = await claim(session);
  assert.equal(await finish(retry, null), true);
  assert.equal(
    await value(
      "(select count(*)::int from wallet_passes where issued_at is not null)",
    ),
    1,
  );
  await db.exec(
    "reset role; update riviera_jugadores set categoria='3ra_fuerza'; set role service_role",
  );
  assert.equal((await read()).category, "3ra_fuerza");
  await db.exec(
    "reset role; update riviera_jugadores set estado='inactivo'; set role service_role",
  );
  assert.equal(await read(), null);
  await db.exec(
    "reset role; update riviera_jugadores set estado='activo'; set role service_role",
  );
  const next = () => value("to_jsonb(wallet_claim(null,null,null))");
  assert.equal(await next(), null);
  await manage(admin, "sync", id);
  const interrupted = await next();
  await db.exec(
    "reset role; update wallet_passes set lease_until=now()-interval '1 minute'; set role service_role",
  );
  const recovered = await next();
  assert.equal(await finish(interrupted, null), false);
  assert.equal(await finish(recovered, "timeout"), true);
  for (let attempt = 2; attempt <= 6; attempt++) {
    await db.exec(
      "reset role; update wallet_passes set next_sync=now(); set role service_role",
    );
    assert.equal(await finish(await next(), "timeout"), true);
  }
  assert.equal(
    await value("(select next_sync is null and attempts=6 from wallet_passes)"),
    true,
  );
  await manage(admin, "sync", id);
  assert.equal(await finish(await next(), null), true);
  await value("wallet_logout($1)", [session]);
  await assert.rejects(claim(session), /forbidden/);
  assert.equal(await manage(admin, "authorize", profile), id);
  assert.equal(await activate(code), id);
  const busy = await claim(session);
  await manage(admin, "revoke", id);
  assert.equal(await finish(busy, null), false);
  assert.equal(await walletRead(), null);
  assert.equal(await read(), null);
  await assert.rejects(claim(session), /forbidden/);
  assert.equal(
    await value(
      "(select count(*)::int from wallet_audit where operation='revoke')",
    ),
    1,
  );
  await db.exec("reset role");
  await db.exec(photoRollback);
  await assert.rejects(db.exec(rollback), /Conservar/);
});

test("0225 aísla el respaldo y conserva los permisos efectivos de Coaching", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table _backup_0180_americano_correccion_ajustes(id int);
    grant all on _backup_0180_americano_correccion_ajustes to public, anon, authenticated;
    create function coach_audit_write(text) returns int language sql as $$select 1$$;
    create function schedule_coach_class(int) returns int language sql as $$select 1$$;
    create function schedule_coach_class(text) returns int language sql as $$select 2$$;
    revoke execute on function schedule_coach_class(text) from public;
    grant execute on function schedule_coach_class(text) to anon, service_role;
    create function verify_student_invitation(text) returns int language sql as $$select 3$$;
  `);
  const sql = fs.readFileSync("supabase/migrations/0225_wallet_access_hardening.sql", "utf8");
  await db.exec(sql);
  await db.exec(sql);
  const { rows } = await db.query(`
    select relrowsecurity as rls,
      has_function_privilege('authenticated','coach_audit_write(text)','execute') as audit,
      has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') as guest,
      has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') as member,
      has_function_privilege('anon','schedule_coach_class(int)','execute') as public_rpc,
      has_function_privilege('anon','schedule_coach_class(text)','execute') as direct_rpc,
      has_function_privilege('authenticated','schedule_coach_class(int)','execute') as auth_rpc,
      has_function_privilege('authenticated','schedule_coach_class(text)','execute') as denied,
      has_function_privilege('service_role','schedule_coach_class(text)','execute') as service,
      has_function_privilege('anon','verify_student_invitation(text)','execute') as invitation
    from pg_class where relname='_backup_0180_americano_correccion_ajustes'
  `);
  assert.deepEqual(rows, [{ rls: true, audit: false, guest: false, member: false, public_rpc: false,
    direct_rpc: false, auth_rpc: true, denied: false, service: true, invitation: true }]);
});
