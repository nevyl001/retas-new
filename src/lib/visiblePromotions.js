// Claims are historical snapshots, never a source of published promotions.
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

module.exports = { visiblePromotions };
