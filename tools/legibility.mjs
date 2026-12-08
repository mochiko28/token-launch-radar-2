// Measure text in the captured viewport, independently of the wrap baseline.
export function measureLegibility() {
  const tolerance = 0.125;
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const textNodes = document.createNodeIterator(document.body, NodeFilter.SHOW_TEXT);
  const fragmentRange = document.createRange();
  const fragments = [];
  const cells = new Map();
  const styles = new Map();
  const clippingBounds = new Map([[document.body, viewport]]);

  function style(element) {
    if (!styles.has(element)) styles.set(element, getComputedStyle(element));
    return styles.get(element);
  }

  function visibleArea(element) {
    const cached = clippingBounds.get(element);
    if (cached) return cached;
    const area = { ...visibleArea(element.parentElement) };
    const css = style(element);
    if (css.overflowX !== 'visible' || css.overflowY !== 'visible') {
      const { left, top } = element.getBoundingClientRect();
      if (css.overflowX !== 'visible') {
        area.left = Math.max(area.left, left + element.clientLeft);
        area.right = Math.min(area.right, left + element.clientLeft + element.clientWidth);
      }
      if (css.overflowY !== 'visible') {
        area.top = Math.max(area.top, top + element.clientTop);
        area.bottom = Math.min(area.bottom, top + element.clientTop + element.clientHeight);
      }
    }
    clippingBounds.set(element, area);
    return area;
  }

  function label(element) {
    const id = element.closest('[id]');
    const cell = element.closest('td,th');
    const prefix = id ? '#' + id.id + ' ' : '';
    return cell ? prefix + cell.localName + ' ' + (cell.parentElement.rowIndex + 1) + ':' + (cell.cellIndex + 1)
      : prefix + element.localName;
  }

  for (let textNode = textNodes.nextNode(); textNode; textNode = textNodes.nextNode()) {
    const element = textNode.parentElement;
    const value = textNode.data.trim();
    if (!value || element.closest('script,style,option,title,.sr-only') || style(element).visibility !== 'visible') continue;
    let closed = element.closest('details:not([open])');
    while (closed && closed.querySelector(':scope > summary')?.contains(element)) {
      closed = closed.parentElement.closest('details:not([open])');
    }
    const cell = element.closest('td,th');
    if (closed !== null) continue;
    const bounds = visibleArea(element);
    const fontSize = parseFloat(style(element).fontSize);
    const leading = parseFloat(style(element).lineHeight);
    const svg = Boolean(element.closest('svg'));
    const end = textNode.data.trimEnd().length;
    fragmentRange.setStart(textNode, end - value.length);
    fragmentRange.setEnd(textNode, end);
    const measured = Array.from(fragmentRange.getClientRects()).filter(({ height, width }) => height && width);
    for (const rect of measured) {
      const lineHeight = Number.isFinite(leading) ? leading : rect.height;
      // Range rectangles use font metrics. Center the CSS line height on each text fragment.
      const center = rect.top + (rect.bottom - rect.top) / 2;
      const half = (svg ? rect.height : lineHeight) / 2;
      const left = Math.max(rect.left, bounds.left);
      const right = Math.min(rect.right, bounds.right);
      const top = Math.max(center - half, bounds.top);
      const bottom = Math.min(center + half, bounds.bottom);
      const visible = right - left > tolerance && bottom - top > tolerance;
      if (visible) fragments.push({ left, right, top, bottom, element, value });
      if (!cell) continue;
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push({ center, fontSize, lineHeight, visible });
    }
  }

  const tightCells = [];
  for (const [cell, parts] of cells) {
    if (!parts.some(part => part.visible)) continue;
    // Inline labels in a different size can shift the center of a shared baseline.
    const centers = [];
    for (const { center, fontSize } of parts) {
      if (centers.every(y => Math.abs(center - y) > fontSize / 3)) centers.push(center);
    }
    if (centers.length < 2) continue;
    const tight = parts.find(part => part.lineHeight + 1e-6 < 1.2 * part.fontSize);
    if (tight) tightCells.push({ cell: label(cell), lines: centers.length,
      fontSize: tight.fontSize, lineHeight: tight.lineHeight, text: cell.textContent.trim() });
  }

  const overlaps = [];
  const active = [];
  fragments.sort((a, b) => a.top - b.top);
  for (const fragment of fragments) {
    for (let i = active.length - 1; i >= 0; i--) {
      const other = active[i];
      if (other.bottom <= fragment.top + tolerance) {
        active.splice(i, 1);
        continue;
      }
      const width = Math.min(fragment.right, other.right) - Math.max(fragment.left, other.left);
      const height = Math.min(fragment.bottom, other.bottom) - fragment.top;
      if (fragment.element !== other.element && width > tolerance && height > tolerance) {
        overlaps.push({ first: label(other.element), second: label(fragment.element),
          text: [other.value, fragment.value], width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100 });
      }
    }
    active.push(fragment);
  }
  return { fragments: fragments.length, overlaps, tightCells };
}
