var radarData = {};

function togglePin(pins, id) {
 const next = new Set(pins);
 if (!next.delete(id)) next.add(id);
 return next;
}

function pinnedFirst(rows, pins) {
 const isPinned = row => pins.has(row.p.slug);
 return rows.filter(isPinned).sort((a, b) => a.rank - b.rank)
  .concat(rows.filter(row => !isPinned(row)));
}
