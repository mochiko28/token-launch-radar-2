// This function runs in the captured page, after the dashboard and its fonts load.
export function measureWraps() {
  const cells = 'th,td,.checklist li';
  const blocks = 'address,article,aside,button,div,figcaption,figure,footer,form,h1,h2,h3,header,label,li,main,nav,output,p,section,small,strong,summary,text,tspan';
  const textRange = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.nodeType === Node.TEXT_NODE || node.localName === 'br' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
  });
  const groups = new Map();
  const round = value => Math.round(100 * value) / 100;

  function key(element) {
    if (element.id) return '#' + element.id;
    if (element.dataset.watch) return 'watch:' + element.dataset.watch;
    const row = element.closest('.board tr[data-row]');
    if (row) {
      const slug = new URLSearchParams(row.querySelector('.name a').hash.slice(1)).get('selected');
      return 'board:' + slug + ':' + (element.matches('.decision') ? 'decision' : element.cellIndex + 1);
    }
    const prefix = element.matches('th,td') && element.closest('table');
    if (prefix) {
      const name = prefix.closest('.featured') ? 'preview' : prefix.closest('#steps') ? '#steps' : prefix.className.split(' ')[0];
      const leadingCheck = element.parentElement.cells[0].classList.contains('step-check');
      if (name) return name + ':' + element.parentElement.rowIndex + ':' + (element.cellIndex + (leadingCheck ? 0 : 1));
    }
    const { localName, parentElement } = element;
    if (!parentElement || parentElement === document.body) return localName;
    const siblings = [...parentElement.children].filter(sibling => sibling.localName === localName);
    return key(parentElement) + '/' + localName + (siblings.length > 1 ? ':' + (siblings.indexOf(element) + 1) : '');
  }

  function put(group, flow, rect, value) {
    // An SVG label follows its text baseline even when the chart rotates it.
    const center = flow.svg ? 0 : (rect.top + rect.bottom) / 2;
    let line = group.lines.find(candidate =>
      Math.abs(candidate.center - center) < Math.max(candidate.height, rect.height) * .45);
    if (!line) {
      line = { center, height: rect.height, top: rect.top, bottom: rect.bottom, parts: [], left: rect.left, right: rect.right };
      group.lines.push(line);
    }
    line.top = Math.min(line.top, rect.top);
    line.bottom = Math.max(line.bottom, rect.bottom);
    line.left = Math.min(line.left, rect.left);
    line.right = Math.max(line.right, rect.right);
    line.parts.push({ flow, value });
  }

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { parentElement: parent } = node;
    if ((node.nodeType === Node.TEXT_NODE && !node.data.trim()) || parent.closest('script,style,option,title,.sr-only')) continue;
    let hidden = false;
    const closedDetails = 'details:not([open])';
    for (let closed = parent.closest(closedDetails); closed; closed = closed.parentElement.closest(closedDetails)) {
      if (closed.querySelector(':scope > summary')?.contains(parent)) continue;
      hidden = true;
      break;
    }
    if (hidden) continue;
    const { visibility } = getComputedStyle(parent);
    if (visibility !== 'visible') continue;
    let flow = parent.closest(blocks) || parent;
    if (flow.matches('small,strong') && getComputedStyle(flow).display === 'inline') flow = flow.parentElement.closest(blocks) || flow;
    const element = parent.closest('.pin,.decision,' + cells) || (flow.matches('strong') ? flow.parentElement : flow);
    if (!groups.has(element)) groups.set(element, { lines: [], flows: new Map(), last: null });
    const group = groups.get(element);
    if (!group.flows.has(flow) || node.localName === 'br') group.flows.set(flow, { svg: flow.matches('text,tspan') });
    if (node.localName === 'br') continue;
    const flowId = group.flows.get(flow);

    for (const { 0: token, index } of node.data.matchAll(/\S+/gu)) {
      textRange.setStart(node, index);
      textRange.setEnd(node, index + token.length);
      const rects = [...textRange.getClientRects()].filter(rect => rect.width && rect.height);
      if (!rects.length) continue;
      const space = index ? /\s/u.test(node.data[index - 1]) : /\s$/u.test(group.last?.data ?? '') || /\s$/u.test(node.previousSibling?.textContent ?? '');
      if (rects.length === 1) {
        put(group, flowId, rects[0], (space ? ' ' : '') + token);
      } else {
        // Preserve each fragment of an emergency break inside a number or name.
        if (space) put(group, flowId, rects[0], ' ');
        for (let start = index; start < index + token.length;) {
          const end = start + (node.data.codePointAt(start) > 0xffff ? 2 : 1);
          textRange.setStart(node, start);
          textRange.setEnd(node, end);
          const rect = textRange.getBoundingClientRect();
          if (rect.width && rect.height) put(group, flowId, rect, node.data.slice(start, end));
          start = end;
        }
      }
      group.last = node;
    }
  }

  const lineText = line => line.parts.map(part => part.value).join('').trim();
  const sharesFlow = (line, neighbor) => neighbor?.parts.some(part => line.parts.some(({ flow }) => part.flow === flow));
  function isOrphan(line, previous, next) {
    if (!sharesFlow(line, previous) && !sharesFlow(line, next)) return false;
    const words = lineText(line).split(/\s+/u);
    return words.filter(word => /[\p{L}\p{N}%]/u.test(word)).length === 1;
  }

  const elements = {};
  for (const [element, group] of groups) {
    if (!group.lines.length) continue;
    const lines = group.lines.sort((a, b) => a.center - b.center);
    const keyName = key(element);
    if (keyName in elements) throw new Error('Duplicate wrap key: ' + keyName);
    const preview = keyName.startsWith('preview:');
    const summary = preview && element.querySelector('summary');
    const markerLeft = summary && getComputedStyle(summary).display === 'list-item' ?
      summary.getBoundingClientRect().left : Infinity;
    elements[keyName] = {
      lines: lines.map(lineText),
      orphans: lines.flatMap((line, index) => isOrphan(line, lines[index - 1], lines[index + 1]) ? [index] : []),
      ...(element.matches(cells) && { width: round(element.getBoundingClientRect().width) }),
      visible: lines.some(line => line.left < innerWidth && line.right > 0 && line.top < innerHeight && line.bottom > 0),
      ...(preview && {
        left: round(Math.min(markerLeft, ...lines.map(line => line.left))),
        right: round(Math.max(...lines.map(line => line.right)))
      })
    };
  }
  return elements;
}
