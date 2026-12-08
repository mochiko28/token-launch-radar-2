module.exports = function exitReading(name, label, current) {
  const amount = parseFloat(label.replace(/[$,]/g, ''));
  const scale = { K: 1e3, M: 1e6, B: 1e9 }[label.at(-1)];
  // Match the precision of the plan's published threshold.
  const threshold = Number.isNaN(amount) ? null : scale ? Math.round(amount * scale) : name === 'odds' ? amount / 100 : amount;
  const ceiling = name === 'cap';
  if (!Number.isFinite(current) || (ceiling && current <= 0)) current = null;
  if (current === null || threshold === null) return { name, threshold, current, headroom: null, status: 'ok' };
  const headroom = ceiling ? threshold - current : current - threshold;
  const near = ceiling ? current >= threshold * .9 : current <= threshold * 1.1;
  return { name, threshold, current, headroom, status: headroom < 0 ? 'hit' : near ? 'near' : 'ok' };
};
