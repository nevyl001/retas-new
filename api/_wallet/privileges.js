const { check } = require("./core");
const { enabled } = require("./membership");

async function privileges(db, body, actor, session) {
  const {operation:op,input={},rivieraId}=body;
  check(enabled() && (actor ? process.env.RIVIERA_MASTER==="true" && ["catalog","save","redeem","report"].includes(op) : session && ["list","view","click","request"].includes(op)),403);
  check(input && typeof input==="object"&&!Array.isArray(input));
  if(op==="save"){
    for(const key of ["logo","image"]){
      const src=input[key];
      if(!src) continue;
      if(key==="logo" && /^https:\/\/www\.rivieraopen\.com\/img\/sponsors\/(belicona|seltz)\.png$/.test(src))continue;
      check(typeof src==="string"&&src.length<=64000&&/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(src));
      const info=await require("sharp")(Buffer.from(src.split(",")[1],"base64"),{limitInputPixels:1600000}).metadata();
      check(info.format==="webp"&& !info.pages);
    }
    check(["Retas","Torneos","Patrocinadores","Clubes aliados","Productos","Servicios","Experiencias","Promociones exclusivas"].includes(input.category));
    for(const key of ["title","description","terms","sponsor"])check(typeof input[key]==="string"&&input[key].trim()&&input[key].length<=1000);
    if(input.destination) {
      const url=new URL(input.destination);
      check(url.protocol==="https:"&&!url.username&&!url.password&&input.destination.length<=1500);
    }
  }
  const {data,error}=await db.rpc("card_privileges",{p_actor:actor||null,p_session:session||null,p_rid:actor?null:rivieraId,p_op:op,p_input:input});
  // P0002: sesión vencida/revocada (jugador) o código inexistente (admin).
  if(error?.code==="P0002")check(false,actor?404:401,actor?"privilege_code":"session");
  check(!error,409,"privilege");
  return data;
}
module.exports={privileges}
