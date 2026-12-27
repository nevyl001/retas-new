const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");

test("Coaching · migración repetible, titularidad, vigencia y separación de expedientes", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const [club, coach, other, player, second, key, rel, rel2, session, student] =
    Array.from({length:10}, () => randomUUID());
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function is_master_admin() returns boolean language sql as $$select false$$;
    create function current_riviera_coach_id() returns uuid language sql stable as $$
      select auth.uid() where auth.uid() in ('${coach}','${other}')$$;
    create function card_status(text) returns boolean language sql as $$select true$$;
    create function membership_state(uuid,timestamptz) returns jsonb language sql as $$
      select jsonb_build_object('plan',current_setting('test.plan',true))$$;
    create function get_organizador_display_name(uuid) returns text language sql as $$select 'Club'::text$$;
    create function coach_audit_write(text,text,uuid,jsonb) returns void language sql as $$select$$;
    create table wallet_credentials(official_player_key uuid,verified_profile uuid,riviera_id text,session_hash text,
      session_until timestamptz,revoked_at timestamptz,selected_at timestamptz,activated_at timestamptz);
    create table riviera_official_player_identity(official_player_key uuid,canonical_riviera_jugador_id uuid,riviera_id text);
    create table riviera_official_player_profile_link(official_player_key uuid,riviera_jugador_id uuid,organizer_id uuid);
    create table coach_student_account_links(organizador_id uuid,jugador_id uuid,auth_user_id uuid,is_active boolean,verification_method text);
    create table riviera_coaches(id uuid);
    create table coach_club_memberships(coach_id uuid,organizador_id uuid,status text);
    create table organizador_game_modes(organizador_id uuid,coaching_enabled boolean);
    create table coach_player_relationships(id uuid,coach_id uuid,organizador_id uuid,jugador_id uuid,status text,is_primary boolean);
    create table coach_class_ledger(relationship_id uuid,coach_id uuid,organizador_id uuid,jugador_id uuid);
    create table coach_player_class_balances(like coach_class_ledger);
    create table coach_session_private_notes(session_id uuid primary key,body text,updated_by uuid,updated_at timestamptz);
    create table coach_sessions(id uuid,relationship_id uuid,coach_id uuid,organizador_id uuid,jugador_id uuid,status text,
      starts_at timestamptz,focus text,prep_message_to_student text,improvements text,next_goals text,reverted_at timestamptz,
      notes_summary text,worked_on text[],areas_to_improve text,recommendations text,motivational_message text,
      followup_updated_at timestamptz,followup_updated_by uuid,updated_at timestamptz);
    create policy old_read on coach_player_relationships for select to authenticated using(true);
    insert into wallet_credentials values ('${key}','${player}','RIV-00000001','verified',now()+interval '1 hour',null,now(),now());
    insert into riviera_official_player_identity values ('${key}','${player}','RIV-00000001');
    insert into coach_student_account_links values ('${club}','${player}','${student}',true,'STUDENT_AUTH_VERIFIED'),
      ('${club}','${second}',gen_random_uuid(),true,'STUDENT_AUTH_VERIFIED');
    insert into coach_club_memberships values ('${coach}','${club}','ACTIVE'),('${other}','${club}','ACTIVE');
    insert into organizador_game_modes values ('${club}',true);
    insert into coach_player_relationships values ('${rel}','${coach}','${club}','${player}','ACTIVE',true),
      ('${rel2}','${other}','${club}','${second}','ACTIVE',true);
    insert into coach_sessions(id,relationship_id,coach_id,organizador_id,jugador_id,status,starts_at,focus,notes_summary)
    values ('${session}','${rel}','${coach}','${club}','${player}','COMPLETED',now(),'Volea','Privado'),
      (gen_random_uuid(),'${rel2}','${other}','${club}','${second}','COMPLETED',now(),'Ajeno','Privado');
  `);
  const migration = readFileSync("supabase/migrations/0224_black_coaching.sql","utf8");
  await db.exec(migration);
  await db.exec(migration);
  const value = async expr => (await db.query("select "+expr+" v")).rows[0].v;
  const read = () => value("card_black_coaching('verified','RIV-00000001')");
  for (const role of ["anon","authenticated","service_role"]) {
    assert.equal(await value(`has_function_privilege('${role}','card_black_coaching(text,text)','execute')`),role==="service_role");
  }
  await db.exec("set test.plan='ID'");
  assert.equal(await read(),null);
  await db.exec("set test.plan='BLACK'");
  assert.equal(await value("card_black_coaching(null,'RIV-00000001')"),null);
  assert.equal(await value("card_black_coaching('verified','RIV-00000002')"),null);
  const result = await read();
  assert.equal(result.length,1);
  assert.equal(result[0].history[0].focus,"Volea");
  assert.doesNotMatch(JSON.stringify(result),/Ajeno|Privado|email|token|phone|auth_user|session_hash/);
  for (const change of [
    "update coach_student_account_links set is_active=false",
    "update coach_student_account_links set verification_method='CLUB_ADMIN'",
    "update coach_player_relationships set status='PAUSED'",
    "update coach_club_memberships set status='INACTIVE'",
    "update organizador_game_modes set coaching_enabled=false",
    `insert into riviera_official_player_profile_link values(gen_random_uuid(),'${player}','${club}')`,
  ]) {
    await db.exec("begin;"+change);
    assert.deepEqual(await read(),[]);
    await db.exec("rollback");
  }
  const edit = () => value(`update_coach_class_followup('${session}')`);
  for (const actor of [student,other,coach]) {
    await db.exec(`set test.uid='${actor}'; set role authenticated`);
    assert.equal(await value(`exists(select from coach_player_relationships where id='${rel}')`),actor===coach);
    assert.equal((await edit()).ok,actor===coach);
    await db.exec("reset role");
  }
  await db.exec("update coach_club_memberships set status='INACTIVE'");
  assert.equal((await edit()).ok,false);
  await db.exec("update wallet_credentials set revoked_at=now()");
  assert.equal(await read(),null);
});
