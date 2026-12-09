// Geometry checks run in the page so their coordinates are CSS pixels.
export const measureLayout = function layoutReport() {
  const capture = document.documentElement.dataset.capture;
  const panels = '.panel,.closest,.checklist,.scroll,.proof,.basket,.callout,.what-if,#biggest-movers,#alert-rules';
  const closedDetails = 'details:not([open])';
  const boxes = new Map(), fontCounts = {}, issues = [];
  const slop = .5;
  const px = value => parseFloat(value) || 0;
  const round = number => Math.round(100 * number) / 100;
  const boxFor = selector => boxes.get(document.querySelector(selector));
  function describe(element) {
    if (element === document.body) return '';
    if (element.id !== '') return `#${element.id}`;
    const classes = (element.getAttribute('class') || '').split(/\s+/).filter(Boolean).map(name => '.' + name).join('');
    const tag = element.localName + classes;
    const key = element.getAttribute('data-row') || element.getAttribute('data-watch');
    const parent = element.parentElement;
    const position = parent ? Array.prototype.indexOf.call(parent.children, element) + 1 : 1;
    const part = tag + (key ? '[' + key + ']' : ':nth-child(' + position + ')');
    return parent && parent !== document.body ? describe(parent) + ' > ' + part : part;
  } // Stop the diagnostic path at the nearest named element.
  function fullyInView(bounds) {
    return bounds.width > 0 && bounds.height > 0 &&
      bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
  } // Use full containment for screenshot coverage counts.
  function inView(element) {
    const measured = boxes.get(element);
    return Boolean(measured && fullyInView(measured.rect));
  } // Unmeasured elements cannot be counted as visible.
  function count(selector) {
    return Array.from(document.querySelectorAll(selector)).reduce((n, element) => n + Number(inView(element)), 0);
  } // Share viewport semantics across the element counts.
  const checklistItems = '.checklist li';
  function clippedByDisclosure(element) {
    let ancestor = element.parentElement;
    while (ancestor) {
      const details = ancestor.closest(closedDetails);
      if (!details) return false;
      const summary = details.querySelector(':scope > summary');
      if (!summary || !summary.contains(element)) return true;
      ancestor = details.parentElement;
    } // An inner summary can still be hidden by an outer disclosure.
    return false;
  } // The ancestor walk starts above the element itself.
  function measureBox(element) {
    if (!element.matches('svg,text,tspan') && element.closest('svg')) return;
    if (clippedByDisclosure(element)) return;
    const bounds = element.getBoundingClientRect();
    if (!(bounds.width && bounds.height)) return;
    if (capture && bounds.top >= innerHeight) return;
    const computed = getComputedStyle(element);
    if (['hidden', 'collapse'].includes(computed.visibility)) return;
    const left = bounds.left + px(computed.borderLeftWidth);
    const right = bounds.right - px(computed.borderRightWidth);
    const box = { rect: bounds, font: computed.fontSize, innerLeft: left, innerRight: right };
    box.contentLeft = left + px(computed.paddingLeft);
    box.contentRight = right - px(computed.paddingRight);
    return box;
  } // Store the padding and border edges separately.
  // Use selectors in diagnostics so an overflow can be located in the capture.
  const recordOverflow = (element, rule, details) =>
    issues.push(Object.assign({ element: describe(element), check: rule }, details));
  function recordEdgeOverflow(element, bounds, container, [left, right], text) {
    const before = Math.max(0, left - bounds.left);
    const after = Math.max(0, bounds.right - right);
    if (Math.max(before, after) <= slop) return;
    const details = { container: describe(container), left: round(before), right: round(after) };
    if (text) details.text = text;
    recordOverflow(element, text ? 'text bounds' : 'element bounds', details);
  } // Distance is rounded only after the overflow check.
  const sampleFont = size => { fontCounts[size] = (fontCounts[size] || 0) + 1; };
  // These three passes measure scroll spill, panel boundaries, and individual text fragments.
  for (const item of document.querySelectorAll('html,body,body *')) {
    const measured = measureBox(item);
    if (!measured) continue;
    boxes.set(item, measured);
    const { scrollWidth, clientWidth } = item;
    if (!clientWidth || scrollWidth <= clientWidth) continue;
    const detail = { scrollWidth, clientWidth };
    if (item.matches('th,td,small')) detail.text = item.textContent.trim();
    recordOverflow(item, 'scrollWidth > clientWidth', detail);
  } // Skip empty boxes before checking their client width.
  boxes.forEach((measured, item) => {
    const container = item.parentElement?.closest(panels);
    const panel = boxes.get(container);
    if (panel) recordEdgeOverflow(item, measured.rect, container, [panel.contentLeft, panel.contentRight]);
    if (item.matches('input:not([type=range]), select') && fullyInView(measured.rect)) sampleFont(measured.font);
  }); // Count controls using their CSS font size.
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const textRange = document.createRange();
  const measureText = node => {
    const item = node.parentElement;
    const content = node.textContent.trim();
    const measured = boxes.get(item);
    if (!content || !measured || item.matches(closedDetails) || item.closest('script,style,option,title')) return;
    textRange.selectNodeContents(node);
    const fragments = Array.from(textRange.getClientRects()).filter(({ width, height }) => width && height);
    if (fragments.some(fullyInView)) sampleFont(measured.font);
    const decision = item.closest('.decision');
    const cell = item.closest('th,td,' + panels);
    const limits = boxes.get(cell);
    if (!limits) return;
    // A decision can extend below the preceding metrics if it avoids their text.
    const neighbors = decision ? Array.from(cell.parentElement.cells).slice(innerWidth <= 1280 ? -4 : -3, -1) : [];
    const left = boxes.get(neighbors[0])?.innerLeft ?? limits.innerLeft;
    for (const fragment of fragments) {
      recordEdgeOverflow(item, fragment, cell, [left, limits.innerRight], content);
      if (fragment.left >= limits.innerLeft) continue;
      for (const neighbor of neighbors) {
        textRange.selectNodeContents(neighbor);
        for (const label of textRange.getClientRects()) {
          const width = Math.min(label.right, fragment.right) - Math.max(label.left, fragment.left);
          const height = Math.min(label.bottom, fragment.bottom) - Math.max(label.top, fragment.top);
          if (width > 0 && height > 0) {
            recordOverflow(decision, 'decision overlaps metric', { container: describe(neighbor), text: content });
          } // Require intersection on both axes.
        } // A touching edge is not an overlap.
      } // Check each adjacent cell's text independently.
    } // Count separate wrapped fragments against the same horizontal limits.
  }; // Reuse the range for the next text node.
  while (walk.nextNode()) measureText(walk.currentNode);
  const featuredCard = boxFor('.featured');
  const previewTable = boxFor('.featured .steps');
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
  const alertRows = '.alerts > ol > li';
  const alerts = document.querySelectorAll(alertRows);
  function singleLine(selector) {
    let total = 0;
    for (const item of document.querySelectorAll(selector)) {
      const measured = boxes.get(item);
      if (!measured || !fullyInView(measured.rect)) continue;
      const css = getComputedStyle(item);
      const inset = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
        .reduce((sum, property) => sum + px(css[property]), 0);
      total += Number(measured.rect.height - inset <= px(css.lineHeight) + slop);
    }
    return total;
  }
  const alertStrip = document.querySelector('#alert-strip');
  const alertBounds = boxes.get(alertStrip);
  const alertLinks = alertStrip ? alertStrip.querySelectorAll('a') : [];
  const stripMetrics = alertBounds ? {
    total: alertLinks.length,
    visible: Array.from(alertLinks).filter(inView).length,
    lines: round(alertBounds.rect.height / px(getComputedStyle(alertStrip).lineHeight))
  } : null;
  const validation = document.getElementById('validation-strip');
  const validationBox = boxes.get(validation);
  const validationMetrics = validationBox ? {
    height: round(validationBox.rect.height),
    visible: fullyInView(validationBox.rect) && validation.scrollWidth <= validation.clientWidth,
    items: count('#validation-strip span'), singleLineItems: singleLine('#validation-strip span')
  } : null;
  const note = document.querySelector('#radar-parameters');
  const noteBox = boxes.get(note);
  const movers = boxes.get(document.querySelector('#biggest-movers'));
  const copyButton = boxes.get(document.querySelector('#copy-view'))?.rect;
  const exported = boxes.get(document.querySelector('.fields .export'))?.rect;
  const fragment = document.querySelector('#view-fragment');
  const audit = document.querySelector('#rank-audit,#filter-audit');
  const auditBox = boxes.get(audit);
  const rulePanel = boxes.get(document.querySelector('#alert-rules'));
  let featuredTable;
  if (featuredCard && previewTable) {
    const panel = featuredCard.rect;
    const preview = previewTable.rect;
    featuredTable = {
      width: round(preview.width),
      available: round(featuredCard.contentRight - featuredCard.contentLeft),
      leftInset: round(preview.left - panel.left),
      rightInset: round(panel.right - preview.right),
      visible: fullyInView(panel) && fullyInView(preview),
      cardBottom: round(panel.bottom),
      radarBottom: round(boxFor('.radar')?.rect.bottom ?? 0)
    };
  }
  const report = { viewport: [innerWidth, innerHeight], fonts: fontCounts, overflows: issues };
  if (capture) {
    const minimumFonts = {
      '1-board': { '.cover h1': 32, '.cover .formula': 16, '.cover .board-proof': 15,
        '#capital-split tbody td': 17, '#biggest-movers small': 15, '#validation-strip': 16,
        '.featured .steps': 17, '.featured .cap-holdouts': 15,
        '.board thead th': 16, '.board td.value > b': 21, '.board td:last-child > :is(.gain, .loss)': 21 },
      '2-detail': { '#rank-audit': 18, '#steps .steps': 16, '#capture-waterfall': 17 },
      '3-filtered': { '#filter-audit': 17, '#alert-rules': 17, '#radar-parameters': 17, '.alerts ol': 17,
        '.checklist summary': 15, '#portfolio > small:first-of-type': 15, '#funded-actions p': 17 }
    };
    report.captureRegions = Object.fromEntries(Object.entries(minimumFonts[capture]).map(([selector, minimum]) => {
      const element = document.querySelector(selector);
      const box = boxes.get(element);
      return [selector, {
        visible: inView(element),
        font: box ? px(box.font) : 0,
        minimum,
        bottom: box ? round(box.rect.bottom) : null
      }];
    }));
    if (capture === '1-board') {
      report.coverRanks = [...document.querySelectorAll('.board tr[data-row]')].filter(inView)
        .map(row => Number(row.cells[0].querySelector('b').textContent));
      report.coverPlans = count('.board tbody td:last-child > .badge');
      report.coverCosts = singleLine('.board .capture-plan-cost');
      report.coverHoldouts = count('.featured .cap-holdouts > *');
      report.coverSteps = count('.featured .steps tbody tr');
      report.coverStepCells = singleLine('.featured .steps tbody :is(th, td):not(:empty)');
      report.coverBoardBottom = round(boxFor('.board')?.rect.bottom ?? 0);
    } else if (capture === '2-detail') {
      report.farmConditions = [...document.querySelectorAll('#steps tbody td:last-child')].filter(cell =>
        inView(cell) && !cell.querySelector(closedDetails) && px(boxes.get(cell).font) >= 16).length;
    } else if (capture === '3-filtered') {
      const positions = document.querySelectorAll('#funded-actions > div');
      report.fundedActions = { total: positions.length, visible: [...positions].filter(inView).length };
      const status = '.radar-status [data-status-rule]';
      report.radarStatus = {
        lines: [...document.querySelectorAll(status)].map(row => [...row.cells].map(cell => cell.textContent).join(' · ')),
        singleLineCells: singleLine(`${status} > :is(th, td)`)
      };
    }
  }
  return Object.assign(report, {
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
    checklist: count(checklistItems),
    alerts: { total: alerts.length, visible: count(alertRows), singleLineActions: singleLine('.next-action') },
    ...(noteBox && {
      radarControls: count('.radar-fields label'), actNow: singleLine('#act-now'),
      radarNoteLines: fullyInView(noteBox.rect) ? round(noteBox.rect.height / px(getComputedStyle(note).lineHeight)) : 0
    }),
    boardControls: count(['.cover .formula', '.board-proof', '.export', '[data-disclosure=assumptions]>summary'].join(',')),
    sharedView: {
      copy: singleLine('#copy-view') === 1,
      besideExport: Boolean(copyButton && exported && copyButton.left >= exported.right &&
        Math.abs(copyButton.top - exported.top) <= slop),
      fragment: Boolean(fragment && fragment.textContent === 'View link · ' + location.hash &&
        singleLine('.filter-context details summary') === 1)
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
    ...(stripMetrics ? { alertStrip: stripMetrics } : {}),
    ...(auditBox && { auditStrip: {
      visible: fullyInView(auditBox.rect) && audit.scrollWidth <= audit.clientWidth,
      lines: singleLine('.audit-strip > div')
    } }),
    ...(validationMetrics ? { validationStrip: validationMetrics } : {}),
    ...(movers && { movers: {
      visible: fullyInView(movers.rect), total: document.querySelectorAll('#biggest-movers li').length,
      singleLines: singleLine('#biggest-movers :is(li,small,h2)'), bottom: round(movers.rect.bottom)
    } }),
    detailAlerts: Number(inView(document.getElementById('detail-alerts'))),
    calendar: singleLine('#plan-calendar') === 1 && singleLine('#calendar-preview') === 1 &&
      boxes.get(document.querySelector('#plan-calendar')).rect.bottom <= boxes.get(document.querySelector('#calendar-preview')).rect.top,
    valueBreakdownLines: singleLine(['#value-breakdown', 'small'].join(' > ')),
    ...(calibration && { calibration: {
      visible: fullyInView(calibration.rect), top: round(calibration.rect.top), bottom: round(calibration.rect.bottom),
      captionLines: singleLine('#calibration-stats'),
      minLabelSize: Math.min(...[...document.querySelectorAll('#calibration-chart text')].map(node => px(getComputedStyle(node).fontSize)))
    } }),
    ...(comparison && {
      comparison: {
        visible: fullyInView(comparison.rect), rows: count('#compare tbody tr'),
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
    ...(featuredTable ? { featuredTable } : {})
  });
}; // The serialized probe has no dependencies outside the page.
