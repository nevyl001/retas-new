const sharp = (...args) => require("sharp")(...args);
const { photoBytes } = require("./photo");
const fs = require("node:fs");
const path = require("node:path");
const http2 = require("node:http2");
const { PKPass } = require("passkit-generator");
const { brand, color, origin, mac, check, data, decrypt } = require("./core");

const passType = () => process.env.APPLE_WALLET_PASS_TYPE;
function configured() {
  return [
    "TEAM_ID",
    "PASS_TYPE",
    "CERT_BASE64",
    "KEY_BASE64",
    "WWDR_BASE64",
  ].every((field) => !!process.env["APPLE_WALLET_" + field]);
}
function assetsReady() {
  return fs.existsSync(path.join(process.cwd(), "public/wallet/apple.svg"));
}
function certificates() {
  check(configured(), 503, "apple_configuration");
  const pem = (name) =>
    Buffer.from(process.env["APPLE_WALLET_" + name + "_BASE64"], "base64");
  return {
    signerCert: pem("CERT"),
    signerKey: pem("KEY"),
    wwdr: pem("WWDR"),
    signerKeyPassphrase: process.env.APPLE_WALLET_KEY_PASSWORD,
  };
}
function signerReady(){
  try {
    const {X509Certificate,createPrivateKey}=require("node:crypto")
    const {signerCert,wwdr,signerKey,signerKeyPassphrase}=certificates()
    const leaf=new X509Certificate(signerCert),ca=new X509Certificate(wwdr)
    return [leaf,ca].every(cert=>Date.parse(cert.validFrom)<=Date.now()&&Date.parse(cert.validTo)>Date.now()) &&
      ca.ca&&ca.subject.includes("Apple Worldwide Developer Relations")&&leaf.verify(ca.publicKey)&&
      leaf.subject.split("\n").includes("UID="+passType())&&
      leaf.subject.split("\n").includes("OU="+process.env.APPLE_WALLET_TEAM_ID)&&
      leaf.checkPrivateKey(createPrivateKey({key:signerKey,passphrase:signerKeyPassphrase}))
  }catch{return false}
}
const authToken = (id) => mac("ApplePass", id);
async function pass(id, card) {
  const icon = fs.readFileSync(
    path.join(process.cwd(), "public/icon-192x192.png"),
  );
  const logo = fs.readFileSync(
    path.join(process.cwd(), "public/riviera-open-isotipo-white.png"),
  );
  const light = card?.plan==="ESSENTIAL";
  const rgb = color
    .slice(1)
    .match(/../g)
    .map((c) => parseInt(c, 16))
    .join(", ");
  const assets = { "icon.png": icon, "logo.png": light ? icon : logo };
  if (card && (!card.plan || card.photo)) {
    const image = card.photo ? photoBytes(card) : logo;
    for (const scale of [1, 2, 3]) {
      const suffix = scale === 1 ? "" : "@" + scale + "x";
      assets["thumbnail" + suffix + ".png"] = await sharp(image)
        .resize(90 * scale, 90 * scale, {
          fit: "contain",
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer();
    }
  }
  const p = new PKPass(assets, certificates(), {
    formatVersion: 1,
    organizationName: brand,
    logoText: "RIVIERA "+(card?.plan||"ID"),
    description: "Riviera ID Digital",
    passTypeIdentifier: passType(),
    teamIdentifier: process.env.APPLE_WALLET_TEAM_ID,
    serialNumber: id,
    sharingProhibited: true,
    voided: !card,
    foregroundColor:light?"rgb(0, 0, 0)":"rgb(255, 255, 255)",
    labelColor:light?"rgb(40, 40, 40)":"rgb(220, 220, 220)",
    backgroundColor: light?"rgb(255, 255, 255)":"rgb(" + rgb + ")",
    webServiceURL: origin() + "/api/wallet-pass",
    authenticationToken: authToken(id),
  });
  p.type = "generic";
  p.primaryFields.push({
    key: "name",
    label: card?.plan==="BLACK"?"BLACK MEMBER":"TITULAR",
    value: card?.name || "Credencial inactiva",
  });
  if (card) {
    p.headerFields.push({
      key: "visits",
      label: card.plan?"DISPONIBLES":"VISITAS",
      value: card.quota ? card.visits+" / "+card.quota : String(card.visits || 0),
    });
    p.secondaryFields.push(
      { key: "rid", label: "RIVIERA ID", value: card.rid },
      { key: "category", label: card.plan?"RANKING":"CATEGORÍA", value: card.category },
    );
    if (card.level)
      p.auxiliaryFields.push({
        key: "level",
        label: "NIVEL",
        value: card.level,
      });
    if (card.ranking)
      p.auxiliaryFields.push({
        key: "ranking",
        label: card.plan?"POSICIÓN":"GLOBAL MX",
        value: card.ranking,
      });
    for (const field of require("./fields").sports(card)) {
      if (!["level", "category", "status"].includes(field.id))
        p.backFields.push({
          key: "detail_" + field.id,
          label: field.header,
          value: field.body,
        });
    }
    if(card.profileUrl)p.backFields.push({key:"rankingLink",label:"Perfil oficial",value:card.profileUrl});
    p.backFields.push({
      key: "profile",
      label: card.plan?"Realizar check-in":"Perfil oficial",
      value: card.url,
    });
    p.setBarcodes({
      format: "PKBarcodeFormatQR",
      message: card.qr, ...(card.plan?{altText:"Identificación en recepción"}:{}),
      messageEncoding: "iso-8859-1",
    });
  }
  const buffer = p.getAsBuffer();
  check(
    p.props.serialNumber === id &&
      p.props.authenticationToken === authToken(id) &&
      p.props.passTypeIdentifier === passType(),
    503,
    "apple_configuration",
  );
  return buffer;
}
function push(token) {
  const cert = certificates();
  return new Promise((resolve, reject) => {
    const client = http2.connect("https://api.push.apple.com", {
      cert: cert.signerCert,
      key: cert.signerKey,
      passphrase: cert.signerKeyPassphrase,
    });
    const timer = setTimeout(() => done(new Error("apns_timeout")), 6500);
    function done(error, status) {
      clearTimeout(timer);
      client.destroy();
      if (error) reject(error);
      else resolve(status);
    }
    client.once("error", done);
    const request = client.request({
      ":method": "POST",
      ":path": "/3/device/" + token,
      "apns-topic": passType(),
      "apns-push-type": "background",
      "apns-priority": "5",
    });
    request.once("error", done);
    request.once("response", (headers) => done(null, headers[":status"]));
    request.end("{}");
  });
}
async function sync(db, job, card, issue) {
  const id = job.credential;
  const buffer = issue ? await pass(id, card) : undefined;
  if (job.changed) {
    check(configured(), 503, "apple_configuration");
    const devices = await data(
      db.from("wallet_devices").select("*").eq("credential", id),
    );
    const results = await Promise.allSettled(
      devices.map(async (d) => {
        const status = await push(decrypt(d.encrypted_push));
        if (status === 410) {
          await data(
            db
              .from("wallet_devices")
              .delete()
              .eq("credential", id)
              .eq("device_hash", d.device_hash)
              .eq("encrypted_push", d.encrypted_push),
          );
        } else check(status === 200, 502, "apple_push");
      }),
    );
    check(
      results.every((r) => r.status === "fulfilled"),
      502,
      "apple_push",
    );
  }
  return { buffer };
}
module.exports = { signerReady, authToken, passType, configured, assetsReady, pass, sync };
