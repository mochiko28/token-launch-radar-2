// Measure laid-out text fragments in the browser, where emergency wraps are observable.
export const measureWraps = function wrapReport() {
  const cellSelector = 'th,td,.checklist li';
  const blocks = 'address article aside button div figcaption figure footer form h1 h2 h3 header label li main nav output p section small strong summary';
  const flowSelector = blocks.split(' ').concat('text', 'tspan').join(',');
  const tokenRange = document.createRange();
  const byElement = new Map();
  const round = x => Math.round(x * 100) / 100;
  const searchableNodes = NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT;
  const walker = document.createTreeWalker(document.body, searchableNodes, {
    acceptNode: item => (item.nodeType === Node.TEXT_NODE || item.localName === 'br')
      ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
  }); // Element nodes are visited only to detect explicit line breaks.
  function pathOf(item) {
    const { id, localName: tag, parentElement: parent, dataset } = item;
    if (id) return `#${id}`;
    if (dataset.watch) return `watch:${dataset.watch}`;
    const boardRow = item.closest('.board tr[data-row]');
    if (boardRow) {
      const link = boardRow.querySelector('.name a');
      const route = new URLSearchParams(link.hash.substring(1));
      return `board:${route.get('selected')}:${item.matches('.decision') ? 'decision' : item.cellIndex + 1}`;
    } // Rank changes do not alter a protocol's wrap key.
    const table = item.matches('th,td') ? item.closest('table') : null;
    if (table) {
      let section = table.className.split(' ')[0];
      if (table.closest('#steps')) section = '#steps';
      if (table.closest('.featured')) section = 'preview';
      const offset = parent.cells[0].classList.contains('step-check') ? 0 : 1;
      if (section) return `${section}:${parent.rowIndex}:${item.cellIndex + offset}`;
    } // Ignore the leading checklist cell when numbering plan columns.
    if (parent === document.body || !parent) return tag;
    const peers = Array.from(parent.children).filter(child => child.localName === tag);
    const suffix = peers.length === 1 ? '' : `:${peers.indexOf(item) + 1}`;
    return `${pathOf(parent)}/${tag}${suffix}`;
  } // Use a sibling ordinal only when a tag repeats.
  function hidden(parent) {
    if (parent.closest('script,style,option,title,.sr-only') || getComputedStyle(parent).visibility !== 'visible') return true;
    const selector = 'details:not([open])';
    let ancestor = parent;
    while (ancestor) {
      const disclosure = ancestor.closest(selector);
      if (!disclosure) break;
      const summary = disclosure.querySelector(':scope > summary');
      if (!summary || !summary.contains(parent)) return true;
      ancestor = disclosure.parentElement;
    } // A summary subtree remains visible in a closed disclosure.
    return false;
  } // Any closed ancestor can hide text beyond its summary.
  function appendPart(lines, flow, bounds, value) {
    // Rotated SVG text still belongs to a single baseline.
    const { top, bottom, height, left, right } = bounds;
    const midpoint = flow.svg ? 0 : top + (bottom - top) / 2;
    const matching = lines.find(line =>
      Math.abs(line.midpoint - midpoint) < .45 * Math.max(line.height, height));
    const part = { flow, value };
    if (!matching) {
      lines.push({ midpoint, height, top, bottom, left, right, parts: [part] });
      return;
    } // Keep the first fragment's baseline for subsequent comparisons.
    Object.assign(matching, {
      top: Math.min(top, matching.top), bottom: Math.max(bottom, matching.bottom),
      left: Math.min(left, matching.left), right: Math.max(right, matching.right)
    }); // Extend the measured bounds while retaining the baseline.
    matching.parts.push(part);
  } // Fragments retain flow identity for the orphan check.
  function collect(item) {
    const { data, parentElement: parent } = item;
    const isBreak = item.localName === 'br';
    if ((!isBreak && !data.trim()) || hidden(parent)) return;
    let block = parent.closest(flowSelector) || parent;
    if (block.matches('small,strong') && getComputedStyle(block).display === 'inline') {
      block = block.parentElement.closest(flowSelector) || block;
    } // Inline labels belong to the enclosing text flow.
    const target = parent.closest('.pin,.decision,' + cellSelector) ||
      (block.matches('strong') ? block.parentElement : block);
    let measurement = byElement.get(target);
    if (!measurement) {
      measurement = { lines: [], flows: new Map(), previous: null };
      byElement.set(target, measurement);
    } // Share one measurement across fragments of the same cell.
    const { lines, flows } = measurement;
    if (isBreak || !flows.has(block)) flows.set(block, { svg: block.matches('text,tspan') });
    if (isBreak) return;
    const flow = flows.get(block);
    for (const match of data.matchAll(/\S+/gu)) {
      const word = match[0], start = match.index;
      tokenRange.setStart(item, start);
      tokenRange.setEnd(item, start + word.length);
      const fragments = Array.from(tokenRange.getClientRects()).filter(box => box.width > 0 && box.height > 0);
      if (fragments.length === 0) continue;
      const needsSpace = start > 0 ? /\s/u.test(data[start - 1]) :
        [measurement.previous?.data, item.previousSibling?.textContent].some(text => /\s$/u.test(text ?? ''));
      if (fragments.length === 1) {
        appendPart(lines, flow, fragments[0], (needsSpace ? ' ' : '') + word);
      } else { // A single token can span several line boxes.
        if (needsSpace) appendPart(lines, flow, fragments[0], ' ');
        let offset = start;
        for (const point of word) {
          tokenRange.setStart(item, offset);
          offset += point.length;
          tokenRange.setEnd(item, offset);
          const fragment = tokenRange.getBoundingClientRect();
          if (fragment.width > 0 && fragment.height > 0) appendPart(lines, flow, fragment, point);
        } // Iterate Unicode code points without bisecting surrogate pairs.
      } // The range excludes collapsed whitespace between tokens.
      measurement.previous = item;
    } // Whitespace ordering carries across adjacent text nodes.
  } // Text grouping is independent from the viewport visibility flag.
  while (walker.nextNode()) collect(walker.currentNode);
  function fragmentsOnScreen(line) {
    return line.right > 0 && line.bottom > 0 && line.left < innerWidth && line.top < innerHeight;
  } // Partially visible lines still contribute to wrap counts.
  function summarize(item, path, lines) {
    const labels = lines.map(({ parts }) => parts.map(({ value }) => value).join('').trim());
    const flows = lines.map(line => new Set(line.parts.map(part => part.flow)));
    const orphans = [];
    for (let i = 0; i < labels.length; i++) {
      const linked = [...flows[i]].some(flow => flows[i - 1]?.has(flow) || flows[i + 1]?.has(flow));
      const words = labels[i].split(/\s+/u).filter(word => /[\p{L}\p{N}%]/u.test(word));
      if (linked && words.length === 1) orphans.push(i);
    } // An isolated flow cannot be an orphan of its neighboring line.
    const report = { lines: labels, orphans };
    if (item.matches(cellSelector)) report.width = round(item.getBoundingClientRect().width);
    report.visible = lines.some(fragmentsOnScreen);
    if (path.startsWith('preview:')) {
      const summary = item.querySelector('summary');
      const marker = summary && getComputedStyle(summary).display === 'list-item'
        ? summary.getBoundingClientRect().left : Infinity;
      report.left = round(Math.min(marker, ...lines.map(fragment => fragment.left)));
      report.right = round(Math.max(...lines.map(fragment => fragment.right)));
    } // Include the disclosure marker in the preview cell measurement.
    return report;
  } // Export the same fields for cells and ordinary text.
  const report = {};
  for (const [item, { lines }] of byElement.entries()) {
    if (lines.length === 0) continue;
    const path = pathOf(item);
    if (path in report) throw new Error(`Duplicate wrap key: ${path}`);
    lines.sort((a, b) => a.midpoint - b.midpoint);
    report[path] = summarize(item, path, lines);
  } // Report line text in CSS order within each element.
  return report;
}; // The function is serialized into the page for the capture probe.
