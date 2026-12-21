const {test}=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {PGlite}=require("@electric-sql/pglite");
const fs=require("node:fs");
test("2.9 · identidad, precio, registro, renovaciones y canjes",async t=>{
const db = new PGlite(),p=randomUUID(),rid="RIV-00000011",session="b".repeat(64);
t.after(()=>db.close())
await require("./fixture.cjs")(db,p,rid);
await db.exec(`alter table riviera_jugadores add fecha_nacimiento date,add created_at timestamptz default now(),add legacy_player_id uuid,add legacy_liga_jugador_id uuid;
alter table jugador_stats add total_partidos int default 21,add racha_actual int;
create table rating_historial(jugador_id uuid,fecha timestamptz,rating_antes numeric,rating_despues numeric);
create table rewards_redemptions(jugador_id uuid,snapshot jsonb,estado text,reserva_hasta timestamptz);create table tournaments(id uuid,name text);create table torneo_express(id uuid,nombre text);
create schema auth;create function auth.uid() returns uuid language sql as $$select null::uuid$$;`)
for(const key of ["0190","0191","0193","0194","0195","0196","0197","0198","0202","0201"]){
const dir="supabase/migrations/";
await db.exec(fs.readFileSync(dir+fs.readdirSync(dir).find(f=>f.startsWith(key+"_")),"utf8"))
}
const sql=async(q,...a)=>(await db.query("select "+q+" as v",a)).rows[0].v;
const admin=(op,x={})=>sql("membership_admin($1,$2,$3)",p,op,JSON.stringify({rid,request:randomUUID(),...x}))
const priv=(op,x={},actor=null)=>sql("card_privileges($1,$2,$3,$4,$5)",actor,session,rid,op,JSON.stringify(x))
const read=()=>sql("membership_player($1,$2,'view')",session,rid)
const card=()=>sql("membership_card29($1,$2)",session,rid)
await sql("membership_pilot($1,'switch',null,true)",p)
const proof="p".repeat(43),nonce="x".repeat(43)
await sql("card_otp($1,$2,$3,'perfil@example.org','5500000000',null)",rid,nonce,proof)
await sql("membership_pilot_mail($1,$2)",rid,proof)
assert.equal(await sql("card_otp($1,$2,$3,null,null,$4)",rid,nonce,proof,session),"ok")
assert.equal((await read()).selected,true)
assert.equal((await read()).quota,10)
assert.equal((await read()).price,99)
assert.equal((await card()).registration,null)
const compact=()=>sql("wallet_compact((select id from wallet_credentials))")
assert.equal((await compact()).state.quota,10)
assert.equal((await compact()).card.rank,undefined)
await db.exec("insert into wallet_passes(credential,provider,next_sync) select id,'google',null from wallet_credentials")
const {clubs}=await priv("catalog",{},p)
const club=clubs.find(x=>x.name==="Club 1").id
await admin("origin",{club,reason:"Registro comprobado"})
assert.equal((await card()).registration.position,null)
assert.equal((await admin("dashboard",{club:"Club 1"})).rows.length,1)
assert.equal((await card()).matches,21)
const event=randomUUID()
await db.query("insert into tournaments values($1,'Prueba')",[event])
const benefit={title:"Prueba",description:"Solo local",terms:"Presencial",kind:"percentage",amount:20,base_mxn:150,club,sponsor:"Prueba",category:"Retas",event_id:event,validation:"code",published_at:"2020-01-01",starts:"2020-01-01",ends:"2099-01-01",enabled:false,capacity:1,per_player:1}
await assert.rejects(priv("save",benefit,randomUUID()))
await assert.rejects(priv("save",{...benefit,amount:-1},p))
await priv("save",benefit,p)
assert.equal((await priv("list")).items,null)
let b=(await priv("report",{},p)).items[0]
await priv("save",{...b,enabled:true},p)
b=(await priv("list")).items[0]
assert(!("destination" in b))
const notices=(op,x={},a=null)=>sql("card_messages($1,$2,$3,$4,$5)",a,session,rid,op,JSON.stringify(x))
const campaign={id:randomUUID(),kind:"promotions",benefit:b.id,starts:"2020-01-01",ends:"2099-01-01"}
await assert.rejects(notices("create",campaign,randomUUID()))
await notices("create",campaign,p)
assert.equal((await notices("read")).messages,null)
const consent={promotions:true,birthday:true,reviews:true}
assert.equal((await notices("preferences",consent)).messages[0].title,b.title)
assert.equal((await notices("dismiss",campaign)).messages,null)
await notices("create",{...campaign,id:randomUUID(),kind:"birthday",benefit:null},p)
assert.equal((await notices("read")).messages,null)
await db.exec("update riviera_jugadores set fecha_nacimiento=(now() at time zone 'America/Mexico_City')::date-interval '20 years'")
assert.match((await notices("read")).messages[0].title,/cumpleaños/)
await assert.rejects(notices("create",{...campaign,id:randomUUID(),kind:"reviews",benefit:null,link:"https://example.org/"},p))
assert.equal((await notices("preferences",{...consent,birthday:false})).messages,null)
await assert.rejects(priv("request",b))
const payment={verified:true,reference:"TEST-1234",mxn:99}
await assert.rejects(admin("confirm",{...payment,mxn:1}))
await admin("confirm",payment)
const previous=(await read()).paidEnd
assert.equal((await compact()).state.quota,30)
assert.equal((await compact()).card.rank,12)
assert.equal(await sql("(select next_sync is not null from wallet_passes)"),true)
assert.equal((await read()).quota,30);assert("duos" in (await card()))
await assert.rejects(admin("confirm",{...payment,previous}))
await assert.rejects(admin("confirm",{...payment,reference:"TEST-5678"}))
await admin("confirm",{...payment,reference:"TEST-5678",previous})
assert((await read()).paidEnd>previous)
await priv("view",b);await priv("click",b)
const {code,final}=await priv("request",b)
assert.equal(final,120)
assert.equal((await priv("request",b)).code,code)
const redeem=()=>priv("redeem",{code,verified:true},p)
const results = await Promise.allSettled([redeem(),redeem()])
assert.equal(results.filter(r=>r.status==="fulfilled").length,1)
await assert.rejects(redeem())
await assert.rejects(priv("request",b))
assert.equal(Number((await priv("report",{},p)).savings),30)
await priv("save",{...benefit,event_id:null,category:"Productos",enabled:true,kind:"fixed",amount:15},p)
const fixed=(await priv("list")).items.find(x=>x.kind==="fixed")
const r=await priv("request",fixed)
assert.equal(r.final,135)
// Una edición de torneo no debe dejar utilizables los códigos ya emitidos.
const tournament=randomUUID()
await db.query("insert into torneo_express values($1,'Torneo')",[tournament])
const promo={...benefit,event_id:tournament,category:"Torneos",enabled:true}
await assert.rejects(priv("save",{...promo,event_id:event},p))
await priv("save",promo,p)
const currentPromo=async()=>(await priv("report",{},p)).items.find(x=>x.event_id===tournament)
const listed=async()=>(await priv("list")).items.some(x=>x.id===original.id)
const original=await currentPromo()
assert(original && await listed())
const issued=await priv("request",original)
await priv("save",{...original,enabled:false},p)
assert.equal(await listed(),false)
await assert.rejects(priv("redeem",{code:issued.code,verified:true},p))
await assert.rejects(priv("save",original,p))
await priv("save",{...await currentPromo(),enabled:true,ends:"2021-01-01"},p)
assert.equal(await listed(),false)
await assert.rejects(priv("request",await currentPromo()))
await priv("save",{...await currentPromo(),ends:"2099-01-01",published_at:"2098-01-01"},p)
assert.equal(await listed(),false)
await admin("downgrade")
assert.equal((await read()).quota,10)
await assert.rejects(priv("redeem",{code:r.code,verified:true},p))
await admin("gift",{duration:"30",reason:"Prueba"})
assert.equal((await compact()).state.quota,30)
assert.equal((await compact()).card.rank,12)
assert.equal(await sql("(select next_sync is not null from wallet_passes)"),true)
assert.equal((await read()).quota,30);assert("duos" in (await card()))
await db.exec("update membership_gifts set starts=now()-interval '2 days',ends=now()-interval '1 day'")
await assert.rejects(priv("request",fixed))
assert.equal((await read()).quota,10)
assert.equal(await sql("(select count(*)::int from wallet_credentials)"),1)
assert.equal((await compact()).state.quota,10)
await db.exec("update wallet_credentials set revoked_at=now()")
assert.equal(await compact(),null)
await db.exec("set role authenticated")
await assert.rejects(sql("wallet_compact(null)"),/permission denied/)
await assert.rejects(priv("report",{},p),/permission denied/)
})
