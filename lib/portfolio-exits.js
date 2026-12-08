module.exports = function portfolioExits(plans, rows, snapshot, exitTriggers, bySlug) {
  const severity = ['ok', 'near', 'hit'];
  const counts = { ok: 0, near: 0, hit: 0 };
  const fundedRows = rows.filter(({ p }) => plans.has(p.slug))
    .sort((a, b) => bySlug(a.p, b.p));
  let nearest = null;
  let distance = Infinity;
  const positions = fundedRows.map(row => {
    const { slug, name: protocol } = row.p;
    const triggers = exitTriggers(plans.get(slug), row, snapshot);
    const status = severity.findLast(level => triggers.some(trigger => trigger.status === level));
    counts[status]++;
    for (const trigger of triggers) {
      const { headroom, threshold } = trigger;
      if (headroom === null) continue;
      // Compare dollar and odds triggers by their absolute distance as a fraction of the threshold.
      const gap = headroom === 0 ? 0 : Math.abs(headroom / threshold);
      if (gap < distance) {
        distance = gap;
        nearest = { slug, protocol, trigger };
      }
    }
    return { slug, status, triggers };
  });
  return { counts, nearest, positions };
};
