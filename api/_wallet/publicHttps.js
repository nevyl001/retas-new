const dns = require("node:dns");
const https = require("node:https");
const ip = require("ipaddr.js");

// Validate the same A record passed to the socket, with no second DNS lookup.
function publicLookup(host, options, done) {
  dns.lookup(host, { family: 4 }, (error, address) => {
    if (error) return done(error);
    if (ip.parse(address).range() !== "unicast")
      return done(new Error("non_public_address"));
    if (options.all) return done(null, [{ address, family: 4 }]);
    done(null, address, 4);
  });
}
function publicHttps(url, { signal, headers }) {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        { headers, signal, lookup: publicLookup, agent: false, family: 4 },
        (res) => {
          const status = res.statusCode;
          const location = res.headers.location;
          if (status !== 200) {
            res.destroy();
            return resolve({
              status,
              ok: false,
              headers: new Map([["location", location]]),
            });
          }
          res.setEncoding("utf8");
          let body = "";
          res.on("error", reject);
          res.on("data", (part) => {
            body += part;
            if (body.length > 262144)
              res.destroy(new Error("response_too_large"));
          });
          res.on("end", () =>
            resolve({ status, ok: true, json: () => JSON.parse(body) }),
          );
        },
      )
      .on("error", reject);
  });
}
module.exports = { publicHttps };
