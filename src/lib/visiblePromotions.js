// Claims are historical snapshots, never a source of published promotions.
function promotionIsOpen(step, now = Date.now()) {
  if (!step || step.status !== "active") return false;
  if (step.starts_at && Date.parse(step.starts_at) > now) return false;
  if (step.ends_at && Date.parse(step.ends_at) <= now) return false;
  return true;
}

function pendingClaims(claims, steps, now = Date.now()) {
  const open = new Set((steps || []).filter(step => promotionIsOpen(step, now)).map(step => step.id));
  return (claims || []).filter(claim => !claim.redeemed_at && claim.step && open.has(claim.step));
}

function visiblePromotions(clubs, now = Date.now()) {
  return clubs.flatMap(club => {
    const steps = (club.steps || []).filter(step =>
      (!step.status || ["active", "locked", "unlocked"].includes(step.status)) &&
      (!step.ends_at || Date.parse(step.ends_at) > now),
    );
    if (!steps.length) return [];
    const ids = new Set(steps.map(step => step.id));
    const claims = (club.claims || []).filter(claim => claim.step && ids.has(claim.step));
    return [{ ...club, steps, claims }];
  });
}

module.exports = { visiblePromotions, pendingClaims, promotionIsOpen };
