const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { dispatchEnrollments } = require("./inbox");

module.exports = async function exercise(t, db, sql, p, rid, session) {
  await db.exec(`
    alter table riviera_official_player_profile_link add organizer_id uuid;
    create table organizer_player_access(local_jugador_id uuid,jugador_id uuid,grantee_organizer_id uuid,is_active boolean);
    create table tournaments(id uuid,user_id uuid,name text,format text,is_public boolean);
    create table tournament_public_config(tournament_id uuid,format text,americano_live jsonb);
    create table tournament_open_registration(id uuid,mode_type text,entity_id uuid,public_slug text,enabled boolean,status text,created_at timestamptz);
    create table tournament_open_registration_entries(registration_id uuid,status text,riviera_jugador_id uuid,official_player_key uuid);
    create table pairs(tournament_id uuid,player1_id uuid,player2_id uuid,is_virtual boolean);
    create table duelos_2v2(id uuid,organizador_id uuid,nombre text,pareja_a_j1_id uuid,pareja_a_j2_id uuid,pareja_b_j1_id uuid,pareja_b_j2_id uuid,es_publico boolean default true);
    create table ligas(id uuid,organizador_id uuid,nombre text,es_publica boolean);
    create table liga_jornadas(id uuid,liga_id uuid,numero int);
    create table liga_jornada_participantes(jornada_id uuid,jugador_id uuid);
  `);
  await db.exec(readFileSync("supabase/sql/proposal-card-enrollments.sql","utf8"));
  const call = (op, x = {}) => sql("card_enrollment_inbox($1,$2,$3,$4)", session, rid, op, x);
  const messages = async () => (await call("inbox")).enrollments;
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/test",
    keys: { auth: "a".repeat(22), p256dh: "p".repeat(87) } };
  await call("push");
  assert.equal((await call("inbox")).pushOff, true);
  assert.equal((await call("push",{subscription: sub})).off, true);
  await call("push",{subscription: sub,explicit:true});
  for (const [index,mode] of ["Round Robin","Americano","Duelo 2 vs 2"].entries()) {
    const id = randomUUID();
    await db.exec(`
      insert into tournaments values('${id}','${p}','Domingo','${mode}',true);
      insert into duelos_2v2 values('${id}','${p}','Domingo',null,null,null,null);
      insert into tournament_open_registration values('${id}','${index===2?"duelo_2v2":"reta"}','${id}','domingo-${index}',true,'open',now());
      insert into tournament_open_registration_entries select '${id}','waitlist','${p}',official_player_key from wallet_credentials;
    `);
    assert.equal((await messages()).length,index);
    await db.exec(`update tournament_open_registration_entries set status='confirmed';
      update tournament_open_registration_entries set status='confirmed';`);
    const rows = await messages();
    assert.equal(rows.length,index+1);
    assert.equal(rows[0].title,"Has sido inscrito en Domingo · "+mode);
    assert.equal(rows[0].cta_url,"/jugar/domingo-"+index);
    assert.equal(rows[0].type,"enrollment");
  }
  await db.exec(`
    update riviera_jugadores set legacy_player_id=id;
    insert into pairs select entity_id,'${p}',null,false from tournament_open_registration where public_slug='domingo-0';
    insert into tournament_public_config select entity_id,'americano_dinamico','{"roster":[{"id":"${p}"}]}'
      from tournament_open_registration where public_slug='domingo-1';
    update duelos_2v2 set pareja_a_j1_id='${p}' where id in
      (select entity_id from tournament_open_registration where public_slug='domingo-2');
  `);
  assert.equal((await messages()).length,3);
  const day = randomUUID();
  await db.exec(`insert into ligas values('${p}','${p}','Riviera League Flex',true);
    insert into liga_jornadas values('${day}','${p}',6);
    insert into liga_jornada_participantes values('${day}','${p}'),('${day}','${p}');`);
  const rows = await messages();
  assert.equal(rows.length,4);
  assert.equal(rows[0].title,"Has sido inscrito en Riviera League Flex · Jornada 6");
  assert.equal(rows[0].cta_url,"/public/liga/"+p+"/jornada/6");
  const old = process.env;
  process.env = {...old,RIVIERA_VAPID_PRIVATE_KEY:"test",RIVIERA_VAPID_PUBLIC_KEY:"test",WALLET_ORIGIN:"https://example.org"};
  t.after(() => { process.env=old; });
  const provider = t.mock.method(require("web-push"),"sendNotification",async (_,body) => {
    assert.deepEqual(Object.keys(JSON.parse(body)).sort(),["cta_url","id","title","type"]);
    const notice = JSON.parse(body);
    assert.equal(notice.title, "Has sido inscrito en una convocatoria");
    throw Object.assign(Error(),{statusCode: notice.id === rows[0].id ? 410 : 503});
  });
  const adapter = { rpc: async (name,args) => ({ data: name==="card_enrollment_batch"
    ? await sql("card_enrollment_batch()")
    : await sql("card_enrollment_expire($1,$2)",args.p_message,args.p_subscription) }) };
  assert.deepEqual((await dispatchEnrollments(adapter)).sort(),["expired","failed","failed","failed"]);
  assert.deepEqual(await dispatchEnrollments(adapter),[]);
  assert.equal(provider.mock.callCount(),4);
  assert.equal((await call("inbox")).push,false);
  assert.equal((await messages()).length,4);
  await call("read",{id:rows[0].id});
  assert.ok((await messages())[0].read_at);
  await call("hide",{id:rows[0].id});
  assert.equal((await messages()).length,3);
  const manual = [randomUUID(), randomUUID(), randomUUID()];
  await call("push");
  await db.exec(`
    insert into tournaments values ('${manual[0]}','${p}','Manual','round_robin',true),
      ('${manual[1]}','${p}','Manual','americano_dinamico',true);
    insert into pairs values ('${manual[0]}','${p}',null,false);
    insert into tournament_public_config values ('${manual[1]}','americano_dinamico','{"roster":[{"id":"${p}"}]}');
    insert into duelos_2v2 values ('${manual[2]}','${p}','Manual','${p}',null,null,null);
    insert into duelos_2v2 values (gen_random_uuid(),'${p}','Privado','${p}',null,null,null,false);
    update tournament_public_config set americano_live=americano_live;
  `);
  const notices = await messages();
  assert.equal(notices.length,6);
  assert.deepEqual(notices.filter(r => r.title.includes("Manual")).map(r => r.cta_url).sort(),
    ["/public/"+manual[0],"/public/americano/"+manual[1],"/public/duelo-2v2/"+manual[2]].sort());
  assert.deepEqual(await dispatchEnrollments(adapter),[]);
  assert.equal(await sql("card_enrollment_inbox('invalid',$1,'inbox','{}')",rid),null);
  assert.equal(await sql("has_function_privilege('anon','card_enrollment_batch()','execute')"),false);
};
