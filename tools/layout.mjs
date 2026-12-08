// Runs inside the dashboard at the capture viewport after its fonts have loaded.
export function measureLayout() {
  const panels = '.panel,.closest,.checklist,.scroll,.proof,.basket,.callout,.what-if,#biggest-movers,#alert-rules';
  const boxes = new Map();
  const overflows = [];
  const fonts = {};
  const tolerance = 0.5;
  const px = value => Number.parseFloat(value) || 0;
  const round = value => Math.round(value * 100) / 100;
  const identify = element => {
    const parts = [];
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const name = node.localName;
      const group = node.getAttribute('class')?.trim().split(/\s+/).filter(Boolean).join('.');
      const key = node.getAttribute('data-row') || node.getAttribute('data-watch');
      const index = node.parentElement ? [...node.parentElement.children].indexOf(node) + 1 : 1;
      parts.unshift(node.id ? '#' + node.id : name + (group ? '.' + group : '') + (key ? '[' + key + ']' : ':nth-child(' + index + ')'));
      if (node.id) break;
    }
    return parts.join(' > ');
  };
  const visible = rect => rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= innerWidth &&
    rect.top >= 0 && rect.bottom <= innerHeight;

  for (const element of document.querySelectorAll('html, body, body *')) {
    if (element.closest('svg') && !element.matches('svg,text,tspan')) continue;
    let hidden = false;
    for (let closed = element.parentElement?.closest('details:not([open])'); closed;
      closed = closed.parentElement?.closest('details:not([open])')) {
      if (closed.querySelector(':scope > summary')?.contains(element)) continue;
      hidden = true;
      break;
    }
    if (hidden) continue;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.visibility === 'collapse') continue;
    const innerLeft = rect.left + px(style.borderLeftWidth);
    const innerRight = rect.right - px(style.borderRightWidth);
    boxes.set(element, {
      rect, innerLeft, innerRight, font: style.fontSize,
      contentLeft: innerLeft + px(style.paddingLeft), contentRight: innerRight - px(style.paddingRight)
    });
    if (element.clientWidth && element.scrollWidth > element.clientWidth) {
      overflows.push({
        element: identify(element), check: 'scrollWidth > clientWidth',
        scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
        ...(element.matches('th,td,small') && { text: element.textContent.trim() })
      });
    }
  }

  function checkEdges(element, rect, container, left, right, text) {
    const excessLeft = left - rect.left;
    const excessRight = rect.right - right;
    if (excessLeft <= tolerance && excessRight <= tolerance) return;
    overflows.push({
      element: identify(element), container: identify(container), check: text ? 'text bounds' : 'element bounds',
      left: round(Math.max(0, excessLeft)), right: round(Math.max(0, excessRight)), ...(text && { text })
    });
  }

  for (const [element, box] of boxes) {
    const panel = element.parentElement?.closest(panels);
    if (boxes.has(panel)) {
      const { contentLeft, contentRight } = boxes.get(panel);
      checkEdges(element, box.rect, panel, contentLeft, contentRight);
    }
    if (element.matches('input:not([type=range]), select') && visible(box.rect)) {
      fonts[box.font] = (fonts[box.font] || 0) + 1;
    }
  }

  const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const measure = document.createRange();
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    const { parentElement: element } = node;
    const value = node.textContent.trim();
    const box = boxes.get(element);
    if (!value || !box || element.matches('details:not([open])') || element.closest('script,style,option,title')) continue;
    measure.selectNodeContents(node);
    const rects = [...measure.getClientRects()].filter(rect => rect.width && rect.height);
    if (rects.some(visible)) fonts[box.font] = (fonts[box.font] || 0) + 1;
    const decision = element.closest('.decision');
    const container = element.closest('th,td,' + panels);
    if (!boxes.has(container)) continue;
    const { innerLeft, innerRight } = boxes.get(container);
    // The decision shares the bottom of the preceding numeric cells when it needs the width.
    const metrics = decision ? [...container.parentElement.cells].slice(innerWidth <= 1280 ? -4 : -3, -1) : [];
    const left = boxes.get(metrics[0])?.innerLeft ?? innerLeft;
    for (const rect of rects) {
      checkEdges(element, rect, container, left, innerRight, value);
      if (rect.left >= innerLeft) continue;
      for (const cell of metrics) {
        measure.selectNodeContents(cell);
        for (const textRect of measure.getClientRects()) {
          if (rect.top < textRect.bottom && rect.bottom > textRect.top && rect.left < textRect.right && rect.right > textRect.left) {
            overflows.push({ element: identify(decision), container: identify(cell), check: 'decision overlaps metric', text: value });
          }
        }
      }
    }
  }

  const count = selector => [...document.querySelectorAll(selector)].filter(element => {
    const box = boxes.get(element);
    return box && visible(box.rect);
  }).length;
  const featured = boxes.get(document.querySelector('.featured'));
  const table = boxes.get(document.querySelector('.featured .steps'));
  const steps = boxes.get(document.querySelector('#steps'));
  const sensitivity = boxes.get(document.querySelector('#sensitivity'));
  const calibration = boxes.get(document.querySelector('#value-calibration'));
  const comparison = boxes.get(document.querySelector('#compare'));
  const comparisonNotes = boxes.get(document.querySelector('#compare-notes'));
  const portfolio = boxes.get(document.querySelector('#portfolio'));
  const stress = boxes.get(document.querySelector('#stress-result'));
  const schedule = boxes.get(document.querySelector('#schedule-result'));
  const budget = boxes.get(document.querySelector('#budget-result'));
  const radar = boxes.get(document.querySelector('.alerts'));
  const alerts = [...document.querySelectorAll('.alerts li')];
  const singleLine = selector => [...document.querySelectorAll(selector)].filter(element => {
    const box = boxes.get(element);
    if (!box || !visible(box.rect)) return false;
    const style = getComputedStyle(element);
    const height = box.rect.height - px(style.paddingTop) - px(style.paddingBottom) -
      px(style.borderTopWidth) - px(style.borderBottomWidth);
    return height <= px(style.lineHeight) + tolerance;
  }).length;
  const strip = document.querySelector('#alert-strip');
  const stripBox = boxes.get(strip);
  const stripLinks = '#alert-strip a';
  const note = document.querySelector('#radar-parameters');
  const noteBox = boxes.get(note);
  const movers = boxes.get(document.querySelector('#biggest-movers'));
  const copyButton = boxes.get(document.querySelector('#copy-view'))?.rect;
  const exported = boxes.get(document.querySelector('.fields .export'))?.rect;
  const fragment = document.querySelector('#view-fragment');
  const rulePanel = boxes.get(document.querySelector('#alert-rules'));
  return {
    viewport: [innerWidth, innerHeight], fonts, overflows,
    boardRows: count('.board tr[data-row]'), boardDecisions: singleLine('.board .decision'), farmSteps: count('#steps tbody tr'),
    ...(steps && { farmProgress: {
      boxes: count('#steps input[type=checkbox][aria-label]'), checked: count('#steps input:checked'),
      statusAboveTable: singleLine('#step-progress') === 1 &&
        boxes.get(document.querySelector('#step-progress')).rect.bottom <= boxes.get(document.querySelector('#steps table')).rect.top,
      exitWatch: singleLine('#step-progress + #exit-watch') === 1,
      delayCost: singleLine('#exit-watch + #delay-cost') === 1 && Boolean(document.querySelector('#delay-cost + table'))
    } }),
    ...(document.querySelector('#pinned-filter') && { pins: {
      chip: singleLine('#pinned-filter') && document.querySelector('#pinned-filter').textContent,
      starred: count('.board .pin[aria-pressed=true]')
    } }),
    checklist: count('.checklist li'),
    alerts: { total: alerts.length, visible: count('.alerts li'), singleLineActions: singleLine('.next-action') },
    ...(noteBox && {
      radarControls: count('.radar-fields label'), actNow: singleLine('#act-now'),
      radarNoteLines: visible(noteBox.rect) ? round(noteBox.rect.height / px(getComputedStyle(note).lineHeight)) : 0
    }),
    boardControls: count('.cover .formula,.board-proof,.export,[data-disclosure=assumptions]>summary'),
    sharedView: {
      copy: singleLine('#copy-view') === 1,
      besideExport: Boolean(copyButton && exported && copyButton.left >= exported.right &&
        Math.abs(copyButton.top - exported.top) <= tolerance),
      fragment: Boolean(fragment && fragment.textContent === 'View link · ' + location.hash &&
        (fragment.children.length ? singleLine('#view-fragment span') === 2 : singleLine('#view-fragment') === 1))
    },
    ...(rulePanel && {
      userRules: {
        input: count('#rule-text'),
        results: singleLine('.rule-results a'), errors: singleLine('#alert-rules .loss'),
        highlighted: count('.board [data-rule-match]'),
        panelBottom: rulePanel.rect.bottom, fragmentHeight: fragment?.getBoundingClientRect().height,
        boardBottom: document.querySelector('.board')?.getBoundingClientRect().bottom,
        lines: [...document.querySelectorAll('.rule-results a,#alert-rules .loss')].map(node => node.textContent)
      }
    }),
    ...(stripBox && {
      alertStrip: {
        total: document.querySelectorAll(stripLinks).length, visible: count(stripLinks),
        lines: round(stripBox.rect.height / px(getComputedStyle(strip).lineHeight))
      }
    }),
    ...(movers && { movers: {
      visible: visible(movers.rect), total: document.querySelectorAll('#biggest-movers li').length,
      singleLines: singleLine('#biggest-movers :is(li,small,h2)'), bottom: round(movers.rect.bottom)
    } }),
    detailAlerts: count('#detail-alerts'),
    calendar: singleLine('#plan-calendar') === 1 && singleLine('#calendar-preview') === 1 &&
      boxes.get(document.querySelector('#plan-calendar')).rect.bottom <= boxes.get(document.querySelector('#calendar-preview')).rect.top,
    valueBreakdownLines: singleLine(['#value-breakdown', 'small'].join(' > ')),
    ...(calibration && { calibration: {
      visible: visible(calibration.rect), top: round(calibration.rect.top), bottom: round(calibration.rect.bottom),
      captionLines: singleLine('#calibration-stats'),
      minLabelSize: Math.min(...[...document.querySelectorAll('#calibration-chart text')].map(node => px(getComputedStyle(node).fontSize)))
    } }),
    ...(comparison && {
      comparison: {
        visible: visible(comparison.rect), rows: count('#compare tbody tr'),
        bottom: round(comparison.rect.bottom), singleLineCells: singleLine('#compare tbody :is(th,td)'),
        notes: count('#compare-notes') === 1 && comparisonNotes.rect.top >= (sensitivity?.rect.bottom ?? Infinity),
        driver: count('#compare-driver') === 1 && singleLine('#compare-sum') === 1,
        verdict: document.querySelectorAll('#compare-verdict').length === singleLine('#compare-verdict')
      }
    }),
    ...(portfolio && radar && {
      portfolio: {
        top: round(portfolio.rect.top), bottom: round(portfolio.rect.bottom), alertsBottom: round(radar.rect.bottom),
        pageHeight: document.documentElement.scrollHeight,
        cells: count('.portfolio-table :is(th,td)'), singleLineCells: singleLine('.portfolio-table :is(th,td)'),
        exitWatch: singleLine('#portfolio > .portfolio-proof > #portfolio-exit-watch') === 1,
        nextWeeks: singleLine('#portfolio > .portfolio-proof + #portfolio-schedule') === 1,
        valueBacktest: !document.querySelector('#value-backtest') || singleLine('#value-backtest') === 1,
        exposure: singleLine('#portfolio > #portfolio-schedule + #portfolio-exposure') === 1 &&
          document.querySelector('#portfolio-exposure').textContent,
        exports: count('#portfolio a[download="portfolio.csv"]'),
        budgetInputs: count('#capital-budget'), budgetTotals: singleLine('#budget-result>small'),
        budgetLines: singleLine('#budget-result>div small')
      }
    }),
    ...(stress && budget && schedule && {
      stress: {
        top: round(stress.rect.top), bottom: round(stress.rect.bottom),
        cells: count('#stress-result td'), singleLineCells: singleLine('#stress-result td'),
        headings: singleLine('#stress-result th'), checkpoint: singleLine('#stress-break-even')
      }
    }),
    ...(schedule && budget && {
      schedule: {
        top: round(schedule.rect.top), bottom: round(schedule.rect.bottom), budgetBottom: round(budget.rect.bottom),
        exports: count('#schedule-result a[download="schedule.csv"]'),
        lines: count('#schedule-result small'), singleLines: singleLine('#schedule-result small')
      }
    }),
    ...(steps && sensitivity && {
      sensitivity: {
        stepsBottom: round(steps.rect.bottom), top: round(sensitivity.rect.top),
        bottom: round(sensitivity.rect.bottom), rows: count('#sensitivity tbody tr')
      }
    }),
    ...(featured && table && {
      featuredTable: {
        width: round(table.rect.width), available: round(featured.contentRight - featured.contentLeft),
        leftInset: round(table.rect.left - featured.rect.left), rightInset: round(featured.rect.right - table.rect.right),
        cardBottom: round(featured.rect.bottom), radarBottom: round(boxes.get(document.querySelector('.radar'))?.rect.bottom ?? 0)
      }
    })
  };
}
