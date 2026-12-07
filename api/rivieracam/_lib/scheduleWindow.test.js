/**
 * Aceptación: [07:00, 23:00) en America/Mexico_City.
 * 06:59:59 excluye · 07:00:00 incluye · 22:59:59 incluye · 23:00:00 excluye.
 * Ejecutar: node --test api/rivieracam/_lib/scheduleWindow.test.js
 */
const assert = require("assert");
const { describe, it } = require("node:test");
const {
  DAY_START_MIN,
  DAY_END_MIN,
  isWithinAuthorizedHours,
  isAuthorizedSlotStartMin,
  clampRangeToAuthorizedHours,
  OUTSIDE_AUTHORIZED_HOURS_MESSAGE,
} = require("./scheduleWindow");

describe("scheduleWindow — horario autorizado Riviera Cam", () => {
  const tz = "America/Mexico_City";
  // 2026-12-06 es CST (UTC-6)
  const at = (localHms) => {
    // localHms = "HH:MM:SS" civil CDMX → ISO UTC aproximado via offset fijo -06:00
    return `2026-12-06T${localHms}-06:00`;
  };

  it("acepta bordes de aceptación 06:59:59 / 07:00 / 22:59:59 / 23:00", () => {
    assert.equal(isWithinAuthorizedHours(at("06:59:59"), tz), false);
    assert.equal(isWithinAuthorizedHours(at("07:00:00"), tz), true);
    assert.equal(isWithinAuthorizedHours(at("22:59:59"), tz), true);
    assert.equal(isWithinAuthorizedHours(at("23:00:00"), tz), false);
  });

  it("slots 15 min: 07-00 primero, 22-45 último; descarta 06-45 y 23-00", () => {
    assert.equal(isAuthorizedSlotStartMin(6 * 60 + 45), false);
    assert.equal(isAuthorizedSlotStartMin(7 * 60), true);
    assert.equal(isAuthorizedSlotStartMin(22 * 60 + 45), true);
    assert.equal(isAuthorizedSlotStartMin(23 * 60), false);
    assert.equal(DAY_START_MIN, 7 * 60);
    assert.equal(DAY_END_MIN, 23 * 60);
  });

  it("recorta tramos que cruzan el borde; vacíos → null", () => {
    assert.deepEqual(clampRangeToAuthorizedHours(6 * 60 + 45, 7 * 60), null);
    assert.deepEqual(clampRangeToAuthorizedHours(22 * 60 + 45, 23 * 60 + 15), {
      startMin: 22 * 60 + 45,
      endMin: 23 * 60,
    });
    assert.deepEqual(clampRangeToAuthorizedHours(23 * 60, 23 * 60 + 15), null);
    assert.deepEqual(clampRangeToAuthorizedHours(7 * 60, 7 * 60 + 15), {
      startMin: 7 * 60,
      endMin: 7 * 60 + 15,
    });
  });

  it("mensaje de fuera de horario para el jugador", () => {
    assert.match(OUTSIDE_AUTHORIZED_HOURS_MESSAGE, /7:00 a\. m\./);
    assert.match(OUTSIDE_AUTHORIZED_HOURS_MESSAGE, /11:00 p\. m\./);
  });
});
