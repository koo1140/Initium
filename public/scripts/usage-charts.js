/*
 * Initium usage charts
 * --------------------
 * A tiny, dependency-free SVG chart renderer for the Usage settings panel.
 * No build step, no modules: drop this file in with a plain <script> tag.
 *
 * Public API (the only global created):
 *
 *   window.InitiumCharts.stackedBars(container, options)
 *     options.labels    string[]  -> one bar per label.
 *     options.series    [{ name, values: number[], color? }]
 *                       First series defaults to var(--accent), the second to
 *                       var(--accent-text); further series use a mixed palette.
 *     options.formatter (value) => string   Optional value formatter used by
 *                       the y-axis, tooltips, legend and screen-reader summary.
 *     options.ariaLabel string              Optional accessible summary.
 *     options.emptyText string              Optional empty-state message.
 *     options.legend    boolean             Default true; series key.
 *     options.totalLabel string             Optional tooltip total label.
 *
 *   window.InitiumCharts.donut(container, options)
 *     options.segments   [{ label, value, color? }]
 *     options.centerValue string|number     Defaults to the formatted total.
 *     options.centerLabel string            Defaults to "Total".
 *     options.formatter  (value) => string
 *     options.ariaLabel  string
 *     options.emptyText  string             Shown in the centre when total = 0.
 *     options.legend     boolean            Default true; under-ring legend.
 *     options.percentOfTotal string         Optional tooltip share template;
 *                       "{percent}" is replaced (e.g. "{percent}% of total").
 *
 *   window.InitiumCharts.horizontalBars(container, options)
 *     options.items      [{ label, value, color?, detail?, tooltipDetail? }]
 *                       "detail" is shown in the row; "tooltipDetail" is the
 *                       optional richer text shown only in the tooltip.
 *     options.formatter  (value) => string
 *     options.ariaLabel  string
 *     options.emptyText  string
 *     options.percentOfTotal string         Optional tooltip share template.
 *
 *   window.InitiumCharts.contributionGraph(container, options)
 *     options.days       [{ date: 'YYYY-MM-DD', value, detail? }]
 *                       One entry per day; missing dates render as empty.
 *     options.unitLabel  string             What one value means (e.g. tasks).
 *     options.formatter  (value) => string
 *     options.noValueText string             Tooltip text for empty days.
 *     options.lessLabel  string             Heat-scale legend start; "Less".
 *     options.moreLabel  string             Heat-scale legend end; "More".
 *     options.ariaLabel  string             May contain {days} and {total}.
 *     options.emptyText  string
 *     options.legend     boolean            Default true; heat scale key.
 *
 * Interactions:
 *   Bar columns, ring segments and horizontal rows show a styled tooltip with
 *   the item's details (the stacked chart aggregates a whole column). The
 *   tooltip is anchored to the hovered data instead of following the pointer,
 *   has a short hide delay so moving between targets does not flicker, and is
 *   shared by every chart on the page. Touch taps pin the tooltip; pressing
 *   Escape, scrolling, resizing or tapping elsewhere dismisses it.
 *
 *   Each chart is also a single keyboard stop: arrow keys (or Home/End) move
 *   through its data points, Escape dismisses the tooltip, and a visually
 *   hidden live region announces the selected values.
 *
 * Behaviour notes:
 *   - Containers are optional: a missing/invalid container is a safe no-op.
 *   - Rendering replaces the container's contents (the mount is chart-only).
 *   - All labels, values and details are written with DOM textContent or
 *     setAttribute, never with user data in innerHTML.
 *   - Numbers are coerced to finite, non-negative values. A chart whose data
 *     is empty or entirely zero renders a muted empty state instead.
 *   - Colours come from CSS custom properties, so the same markup follows the
 *     light/dark theme. Fills inherit the app's --accent / --accent-text and
 *     text inherits --fg / --fg-muted via the stylesheet.
 *   - Every chart has an accessible image summary (role="img" + aria-label);
 *     the bar and donut renderers also emit a visually hidden list with the
 *     full per-item values. Horizontal bars use visible list semantics
 *     (ul/li + role="list"/"listitem").
 *   - No entrance animation. Hover transitions and the tooltip fade are
 *     disabled under prefers-reduced-motion.
 *   - The stacked chart measures its mount and, where ResizeObserver exists,
 *     re-renders on width changes so axis type does not shrink with the SVG.
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var DEFAULT_EMPTY = 'No usage data yet.';
  var ACCENT = 'var(--accent, #d96334)';
  var ACCENT_TEXT = 'var(--accent-text, #96562f)';
  var PALETTE = [
    ACCENT,
    ACCENT_TEXT,
    'color-mix(in srgb, var(--accent, #d96334) 54%, var(--accent-text, #96562f))',
    'color-mix(in srgb, var(--accent-text, #96562f) 62%, var(--fg-muted, #6b7280))',
    'color-mix(in srgb, var(--accent, #d96334) 42%, var(--fg-muted, #6b7280))',
    'var(--fg-muted, #6b7280)'
  ];

  /* ------------------------------------------------------------------ *
   * Small defensive helpers
   * ------------------------------------------------------------------ */

  function isContainer(value) {
    return !!value && typeof value.appendChild === 'function';
  }

  function textOf(value) {
    if (value === null || value === undefined) return '';
    try {
      return String(value);
    } catch (error) {
      return '';
    }
  }

  function labelOf(value, fallback) {
    var label = textOf(value).replace(/^\s+|\s+$/g, '');
    return label || fallback;
  }

  function toNumber(value) {
    if (value === null || value === undefined || value === '') return 0;
    var numeric;
    try {
      numeric = Number(value);
    } catch (error) {
      return 0;
    }
    return isFinite(numeric) && numeric > 0 ? numeric : 0;
  }

  /*
   * Accept ordinary CSS colour tokens but reject anything that could break
   * out of a style/attribute context or trigger a network fetch.
   */
  function safeColor(value, fallback) {
    if (typeof value !== 'string') return fallback;
    var color = value.replace(/^\s+|\s+$/g, '');
    if (!color || color.length > 160) return fallback;
    if (/[<>"'`;{}\\]/.test(color) || /url\s*\(/i.test(color)) return fallback;
    var pattern = /^(?:#[0-9a-f]{3,8}|[a-z][a-z0-9-]*|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|var|light-dark)\([^<>"'`;{}\\]*\))$/i;
    return pattern.test(color) ? color : fallback;
  }

  function compactNumber(value) {
    var numeric = toNumber(value);
    var i;
    if (numeric === 0) return '0';
    if (numeric < 1000) {
      if (numeric >= 100) return String(Math.round(numeric));
      if (numeric >= 1) return String(parseFloat(numeric.toFixed(1)));
      return String(parseFloat(numeric.toFixed(2)));
    }
    var units = [
      { size: 1e12, suffix: 'T' },
      { size: 1e9, suffix: 'B' },
      { size: 1e6, suffix: 'M' },
      { size: 1e3, suffix: 'k' }
    ];
    for (i = 0; i < units.length; i++) {
      var unit = units[i];
      if (numeric < unit.size) continue;
      var scaled = numeric / unit.size;
      var digits = scaled >= 100 ? 0 : 1;
      var rounded = parseFloat(scaled.toFixed(digits));
      if (rounded >= 1000 && i > 0) {
        var previous = units[i - 1];
        return String(parseFloat((numeric / previous.size).toFixed(1))) + previous.suffix;
      }
      return String(rounded) + unit.suffix;
    }
    return String(Math.round(numeric));
  }

  function formatValue(value, formatter) {
    if (typeof formatter === 'function') {
      try {
        var custom = textOf(formatter(value)).replace(/^\s+|\s+$/g, '');
        if (custom) return custom;
      } catch (error) {
        /* A broken consumer formatter must not break the chart. */
      }
    }
    return compactNumber(value);
  }

  function percentText(value, total) {
    if (!(total > 0) || !(value > 0)) return '0%';
    var percent = (value / total) * 100;
    if (percent >= 99.95) return '100%';
    if (percent >= 10) return String(Math.round(percent)) + '%';
    if (percent >= 1) return String(Math.round(percent * 10) / 10) + '%';
    return String(Math.round(percent * 100) / 100) + '%';
  }

  function svgNumber(value) {
    if (!isFinite(value)) return '0';
    return String(Math.round(value * 100) / 100);
  }

  /*
   * Three clean intervals (four grid lines including zero). Values such as
   * 1,234 become a 1,500 axis with 0 / 500 / 1,000 / 1,500 labels.
   */
  function niceScale(maxValue, intervals) {
    intervals = intervals || 3;
    if (!(maxValue > 0)) {
      return { max: 1, step: 1, values: [0, 1, 2, 3] };
    }
    var rawStep = maxValue / intervals;
    var exponent = Math.floor(Math.log(rawStep) / Math.LN10);
    var power = Math.pow(10, exponent);
    var fraction = rawStep / power;
    var niceFraction;
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 2.5) niceFraction = 2.5;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
    var step = niceFraction * power;
    var values = [];
    for (var i = 0; i <= intervals; i++) values.push(step * i);
    return { max: step * intervals, step: step, values: values };
  }

  /* ------------------------------------------------------------------ *
   * DOM builders
   * ------------------------------------------------------------------ */

  function createHtml(tagName, className) {
    var node = document.createElement(tagName);
    if (className) node.className = className;
    return node;
  }

  function createSvgNode(tagName, className) {
    var node = document.createElementNS(SVG_NS, tagName);
    if (className) node.setAttribute('class', className);
    return node;
  }

  function createSvgText(className, x, y, content, anchor) {
    var node = createSvgNode('text', className);
    node.setAttribute('x', svgNumber(x));
    node.setAttribute('y', svgNumber(y));
    if (anchor) node.setAttribute('text-anchor', anchor);
    node.textContent = content;
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  /*
   * Keep the stacked chart's labels at their declared pixel size. The SVG
   * still fills its mount via CSS, but re-measuring on resize avoids the tiny
   * type that a permanently fixed viewBox produces on narrow screens.
   */
  function chartWidth(node) {
    var width = node && node.clientWidth ? node.clientWidth : 0;
    if (!(width > 0)) width = 640;
    return Math.max(300, Math.min(1000, Math.round(width)));
  }

  function disconnectResize(container) {
    var observer = container.__initiumChartsResize;
    if (!observer) return;
    try {
      observer.disconnect();
    } catch (error) {
      /* Ignore: the observer may already be disconnected. */
    }
    try {
      container.__initiumChartsResize = null;
    } catch (error) {
      /* Non-extensible mount; nothing to clean up. */
    }
  }

  function observeResize(container, render) {
    disconnectResize(container);
    if (typeof window.ResizeObserver !== 'function') return;
    var lastWidth = container.clientWidth;
    var observer = new window.ResizeObserver(function () {
      var width = container.clientWidth;
      if (Math.abs(width - lastWidth) < 1) return;
      lastWidth = width;
      disconnectResize(container);
      render();
    });
    try {
      observer.observe(container);
      container.__initiumChartsResize = observer;
    } catch (error) {
      try {
        observer.disconnect();
      } catch (disconnectError) {
        /* Ignore a cleanup failure in an unusual environment. */
      }
    }
  }

  function createRoot(container, modifier) {
    clearNode(container);
    var root = createHtml('div', 'uc-root' + (modifier ? ' ' + modifier : ''));
    container.appendChild(root);
    return root;
  }

  function createChartSvg(className, width, height, label) {
    var svg = createSvgNode('svg', className);
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    svg.setAttribute('role', 'img');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('aria-label', label);
    var title = createSvgNode('title');
    title.textContent = label;
    svg.appendChild(title);
    return svg;
  }

  function renderEmpty(container, emptyText) {
    var root = createRoot(container, 'uc-root--empty');
    var message = createHtml('p', 'uc-empty');
    message.textContent = labelOf(emptyText, DEFAULT_EMPTY);
    root.appendChild(message);
  }

  function createHiddenList() {
    return createHtml('ul', 'uc-sr-only');
  }

  function appendHiddenItem(list, label, detail) {
    var item = createHtml('li');
    item.textContent = label ? label + ': ' + detail : detail;
    list.appendChild(item);
  }

  function createLegend(className, entries) {
    var list = createHtml('ul', 'uc-legend' + (className ? ' ' + className : ''));
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var item = createHtml('li', 'uc-legend-item');
      var swatch = createHtml('span', 'uc-legend-swatch');
      swatch.setAttribute('aria-hidden', 'true');
      swatch.style.backgroundColor = entry.color;
      var label = createHtml('span', 'uc-legend-label');
      label.textContent = entry.label;
      label.setAttribute('title', entry.label);
      item.appendChild(swatch);
      item.appendChild(label);
      if (entry.value !== null && entry.value !== undefined && entry.value !== '') {
        var value = createHtml('span', 'uc-legend-value');
        value.textContent = entry.value;
        item.appendChild(value);
      }
      list.appendChild(item);
    }
    return list;
  }

  /* ------------------------------------------------------------------ *
   * Tooltip + chart interaction
   * ------------------------------------------------------------------ */

  var tooltipEl = null;
  var tooltipHideTimer = 0;
  var tooltipDeactivate = null;

  function ensureTooltip() {
    if (tooltipEl && tooltipEl.parentNode === document.body) return tooltipEl;
    if (!document.body) return null;
    tooltipEl = createHtml('div', 'uc-tooltip');
    tooltipEl.setAttribute('role', 'tooltip');
    tooltipEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(tooltipEl);
    return tooltipEl;
  }

  function clearTooltipHide() {
    if (!tooltipHideTimer) return;
    try {
      window.clearTimeout(tooltipHideTimer);
    } catch (error) {
      /* Ignore: the timer may already have fired. */
    }
    tooltipHideTimer = 0;
  }

  function deactivateTooltipTarget() {
    var deactivate = tooltipDeactivate;
    tooltipDeactivate = null;
    if (typeof deactivate === 'function') deactivate();
  }

  function hideTooltip() {
    clearTooltipHide();
    deactivateTooltipTarget();
    if (!tooltipEl) return;
    tooltipEl.classList.remove('is-visible');
    tooltipEl.setAttribute('aria-hidden', 'true');
  }

  function scheduleTooltipHide() {
    clearTooltipHide();
    tooltipHideTimer = window.setTimeout(function () {
      tooltipHideTimer = 0;
      hideTooltip();
    }, 120);
  }

  function setTooltipTarget(deactivate) {
    tooltipDeactivate = typeof deactivate === 'function' ? deactivate : null;
  }

  function shareText(value, total, template) {
    var percent = percentText(value, total);
    var text = typeof template === 'string' ? template.replace(/^\s+|\s+$/g, '') : '';
    if (!text) return percent;
    if (text.indexOf('{percent}') === -1) return text;
    return text.split('{percent}').join(percent.replace('%', ''));
  }

  function tooltipRow(entry) {
    var row = createHtml('div', 'uc-tooltip-row');
    if (entry.color) {
      var swatch = createHtml('span', 'uc-tooltip-swatch');
      swatch.style.backgroundColor = entry.color;
      swatch.setAttribute('aria-hidden', 'true');
      row.appendChild(swatch);
    }
    var label = createHtml('span', 'uc-tooltip-label');
    label.textContent = textOf(entry.label);
    var value = createHtml('span', 'uc-tooltip-value');
    value.textContent = textOf(entry.value);
    if (entry.share) {
      var share = createHtml('span', 'uc-tooltip-share');
      share.textContent = textOf(entry.share);
      value.appendChild(share);
    }
    row.appendChild(label);
    row.appendChild(value);
    return row;
  }

  function fillTooltip(details) {
    var tooltip = ensureTooltip();
    if (!tooltip || !details) return null;
    clearNode(tooltip);

    var title = createHtml('div', 'uc-tooltip-title');
    if (details.color) {
      var swatch = createHtml('span', 'uc-tooltip-swatch');
      swatch.style.backgroundColor = details.color;
      swatch.setAttribute('aria-hidden', 'true');
      title.appendChild(swatch);
    }
    var titleText = createHtml('span', 'uc-tooltip-title-text');
    titleText.textContent = textOf(details.title);
    title.appendChild(titleText);
    tooltip.appendChild(title);

    if (details.value !== null && details.value !== undefined && details.value !== '') {
      var hero = createHtml('div', 'uc-tooltip-hero');
      if (details.heroLabel) {
        var heroLabel = createHtml('span', 'uc-tooltip-hero-label');
        heroLabel.textContent = textOf(details.heroLabel);
        hero.appendChild(heroLabel);
      }
      var heroValue = createHtml('span', 'uc-tooltip-hero-value');
      heroValue.textContent = textOf(details.value);
      hero.appendChild(heroValue);
      tooltip.appendChild(hero);
    }

    if (Array.isArray(details.rows) && details.rows.length) {
      var rows = createHtml('div', 'uc-tooltip-rows');
      for (var i = 0; i < details.rows.length; i++) {
        if (details.rows[i]) rows.appendChild(tooltipRow(details.rows[i]));
      }
      tooltip.appendChild(rows);
    }

    if (details.detail) {
      var detail = createHtml('div', 'uc-tooltip-detail');
      detail.textContent = textOf(details.detail);
      tooltip.appendChild(detail);
    }

    if (details.foot) {
      var foot = createHtml('div', 'uc-tooltip-foot');
      foot.textContent = textOf(details.foot);
      tooltip.appendChild(foot);
    }

    return tooltip;
  }

  function tooltipText(details) {
    if (!details) return '';
    var parts = [];
    if (details.title) parts.push(textOf(details.title));
    if (details.value !== null && details.value !== undefined && details.value !== '') {
      parts.push(details.heroLabel ? textOf(details.heroLabel) + ' ' + textOf(details.value) : textOf(details.value));
    }
    if (Array.isArray(details.rows)) {
      for (var i = 0; i < details.rows.length; i++) {
        var row = details.rows[i];
        if (!row) continue;
        var rowText = textOf(row.label);
        if (row.value !== null && row.value !== undefined && row.value !== '') {
          rowText += (rowText ? ' ' : '') + textOf(row.value);
        }
        if (row.share) rowText += ' ' + textOf(row.share);
        if (rowText) parts.push(rowText);
      }
    }
    if (details.detail) parts.push(textOf(details.detail));
    if (details.foot) parts.push(textOf(details.foot));
    return parts.join('. ');
  }

  function positionTooltip(tooltip, anchor, placement) {
    var gutter = 10;
    var gap = 10;
    var viewWidth = window.innerWidth || 0;
    var viewHeight = window.innerHeight || 0;
    var width = tooltip.offsetWidth;
    var height = tooltip.offsetHeight;
    var side = placement || 'top';
    var left;
    var top;

    if (side === 'left' || side === 'right') {
      left = side === 'right' ? anchor.right + gap : anchor.left - width - gap;
      if (left < gutter || left + width > viewWidth - gutter) {
        side = side === 'right' ? 'left' : 'right';
        left = side === 'right' ? anchor.right + gap : anchor.left - width - gap;
      }
      top = anchor.top + anchor.height / 2 - height / 2;
    } else {
      top = side === 'bottom' ? anchor.bottom + gap : anchor.top - height - gap;
      if (top < gutter || top + height > viewHeight - gutter) {
        side = side === 'bottom' ? 'top' : 'bottom';
        top = side === 'bottom' ? anchor.bottom + gap : anchor.top - height - gap;
      }
      left = anchor.left + anchor.width / 2 - width / 2;
    }

    left = Math.max(gutter, Math.min(viewWidth - width - gutter, left));
    top = Math.max(gutter, Math.min(viewHeight - height - gutter, top));
    tooltip.style.left = Math.round(left) + 'px';
    tooltip.style.top = Math.round(top) + 'px';
  }

  function showTooltip(details, anchor, placement) {
    if (!details || !anchor) return;
    clearTooltipHide();
    deactivateTooltipTarget();
    var tooltip = fillTooltip(details);
    if (!tooltip) return;
    /* One layout read per show; anchored positioning avoids pointermove reads. */
    positionTooltip(tooltip, anchor, placement);
    tooltip.classList.add('is-visible');
    tooltip.setAttribute('aria-hidden', 'false');
  }

  function svgAnchorRect(svg, x, y, width, height, viewWidth, viewHeight) {
    var rect = svg.getBoundingClientRect();
    var scaleX = viewWidth > 0 ? rect.width / viewWidth : 1;
    var scaleY = viewHeight > 0 ? rect.height / viewHeight : 1;
    var left = rect.left + x * scaleX;
    var top = rect.top + y * scaleY;
    return {
      left: left,
      top: top,
      right: left + width * scaleX,
      bottom: top + height * scaleY,
      width: width * scaleX,
      height: height * scaleY
    };
  }

  /*
   * One controller per chart. It owns hover, touch pinning and keyboard
   * navigation, while the tooltip element and hide timer stay shared.
   */
  function createChartInteraction(root, items, options) {
    if (!root || !Array.isArray(items) || !items.length) return null;
    options = options || {};
    var activeIndex = -1;
    var keyboardIndex = -1;
    var touchPinned = false;
    var source = '';
    var label = labelOf(options.label, '');

    var live = createHtml('span', 'uc-sr-only');
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    root.appendChild(live);
    root.setAttribute('tabindex', '0');
    root.setAttribute('role', 'group');
    root.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End Escape');
    if (label) root.setAttribute('aria-label', label);

    function itemAt(index) {
      return items[index] || null;
    }

    function detailsFor(item) {
      return typeof item.details === 'function' ? item.details() : item.details;
    }

    function anchorFor(item) {
      return typeof item.anchor === 'function' ? item.anchor() : item.anchor;
    }

    function placementFor(item) {
      var placement = typeof item.placement === 'function' ? item.placement() : item.placement;
      return placement || options.placement || 'top';
    }

    function setActive(index, active) {
      var item = itemAt(index);
      if (item && typeof item.setActive === 'function') item.setActive(active);
    }

    function show(index, nextSource) {
      var item = itemAt(index);
      if (!item) return;
      var details = detailsFor(item);
      var anchor = anchorFor(item);
      if (!details || !anchor) return;
      /* Deactivate the previous item before adopting the new state; its
         teardown clears source/pinned flags that we set below. */
      deactivateTooltipTarget();
      activeIndex = index;
      keyboardIndex = index;
      source = nextSource;
      showTooltip(details, anchor, placementFor(item));
      touchPinned = nextSource === 'touch';
      setActive(index, true);
      setTooltipTarget(function () {
        setActive(index, false);
        if (activeIndex === index) activeIndex = -1;
        touchPinned = false;
        source = '';
      });
      if (nextSource === 'keyboard') live.textContent = tooltipText(details);
    }

    function scheduleHide() {
      if (touchPinned) return;
      scheduleTooltipHide();
    }

    function focusIsVisible() {
      try {
        return typeof root.matches !== 'function' || root.matches(':focus-visible');
      } catch (error) {
        return true;
      }
    }

    for (var i = 0; i < items.length; i++) {
      (function (index, item) {
        var element = item.element;
        if (!element) return;
        element.addEventListener('pointerenter', function (event) {
          if (event.pointerType === 'touch') return;
          show(index, 'mouse');
        });
        element.addEventListener('pointerleave', function (event) {
          if (event.pointerType === 'touch') return;
          if (activeIndex === index) scheduleHide();
        });
        element.addEventListener('pointerup', function (event) {
          if (event.pointerType !== 'touch') return;
          show(index, 'touch');
        });
      })(i, items[i]);
    }

    root.addEventListener('focus', function () {
      if (!focusIsVisible()) return;
      show(keyboardIndex < 0 ? 0 : keyboardIndex, 'keyboard');
    });
    root.addEventListener('blur', function () {
      if (source === 'keyboard') hideTooltip();
    });
    root.addEventListener('keydown', function (event) {
      var key = event.key;
      var next = -1;
      if (key === 'Escape' || key === 'Esc') {
        hideTooltip();
        return;
      }
      if (key === 'Home') next = 0;
      else if (key === 'End') next = items.length - 1;
      else if (key === 'ArrowRight' || key === 'ArrowDown') {
        next = keyboardIndex < 0 ? 0 : (keyboardIndex + 1) % items.length;
      } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
        next = keyboardIndex < 0 ? 0 : (keyboardIndex - 1 + items.length) % items.length;
      } else {
        return;
      }
      if (typeof event.preventDefault === 'function') event.preventDefault();
      show(next, 'keyboard');
    });

    return { show: show, hide: hideTooltip };
  }

  if (document.addEventListener) {
    document.addEventListener('pointerdown', function () {
      hideTooltip();
    }, true);
    document.addEventListener('pointercancel', function () {
      hideTooltip();
    }, true);
    document.addEventListener('keydown', function (event) {
      if (event && (event.key === 'Escape' || event.key === 'Esc')) hideTooltip();
    });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('scroll', hideTooltip, true);
    window.addEventListener('resize', hideTooltip);
    window.addEventListener('blur', hideTooltip);
  }

  function topRoundedPath(x, y, width, height, radius) {
    var r = Math.max(0, Math.min(radius, width / 2, height));
    var bottom = y + height;
    return 'M' + svgNumber(x) + ',' + svgNumber(bottom) +
      'L' + svgNumber(x) + ',' + svgNumber(y + r) +
      'Q' + svgNumber(x) + ',' + svgNumber(y) + ' ' + svgNumber(x + r) + ',' + svgNumber(y) +
      'L' + svgNumber(x + width - r) + ',' + svgNumber(y) +
      'Q' + svgNumber(x + width) + ',' + svgNumber(y) + ' ' + svgNumber(x + width) + ',' + svgNumber(y + r) +
      'L' + svgNumber(x + width) + ',' + svgNumber(bottom) + 'Z';
  }

  /* ------------------------------------------------------------------ *
   * Stacked bars
   * ------------------------------------------------------------------ */

  function stackedBars(container, options) {
    if (!isContainer(container)) return;
    disconnectResize(container);
    hideTooltip();
    options = options || {};
    var formatter = typeof options.formatter === 'function' ? options.formatter : null;
    var totalLabel = labelOf(options.totalLabel, 'Total');

    var rawLabels = Array.isArray(options.labels) ? options.labels : [];
    var labels = [];
    var i;
    var j;
    for (i = 0; i < rawLabels.length; i++) {
      labels.push(labelOf(rawLabels[i], 'Period ' + (i + 1)));
    }

    var rawSeries = Array.isArray(options.series) ? options.series : [];
    var series = [];
    for (i = 0; i < rawSeries.length; i++) {
      var definition = rawSeries[i] || {};
      var rawValues = Array.isArray(definition.values) ? definition.values : [];
      var values = [];
      var seriesTotal = 0;
      for (j = 0; j < labels.length; j++) {
        var numericValue = toNumber(rawValues[j]);
        values.push(numericValue);
        seriesTotal += numericValue;
      }
      var fallbackColor = i === 0 ? ACCENT : (i === 1 ? ACCENT_TEXT : PALETTE[i % PALETTE.length]);
      series.push({
        name: labelOf(definition.name, 'Series ' + (i + 1)),
        values: values,
        color: safeColor(definition.color, fallbackColor),
        total: seriesTotal
      });
    }

    var totals = [];
    var hasData = false;
    for (i = 0; i < labels.length; i++) {
      var total = 0;
      for (j = 0; j < series.length; j++) total += series[j].values[i];
      totals.push(total);
      if (total > 0) hasData = true;
    }
    if (!hasData) {
      renderEmpty(container, options.emptyText);
      return;
    }

    var aria = labelOf(options.ariaLabel, '');
    if (!aria) {
      var range = labels.length === 1 ? labels[0] : labels[0] + ' to ' + labels[labels.length - 1];
      var ariaParts = [];
      for (i = 0; i < series.length; i++) {
        ariaParts.push(series[i].name + ' ' + formatValue(series[i].total, formatter));
      }
      aria = 'Usage chart for ' + range + '. ' + ariaParts.join(', ') + '.';
    }

    var root = createRoot(container, 'uc-root--bars');
    var width = chartWidth(root);
    var height = 242;
    var plotLeft = 52;
    var plotRight = width - 12;
    var plotTop = 16;
    var plotBottom = height - 28;
    var plotWidth = plotRight - plotLeft;
    var plotHeight = plotBottom - plotTop;

    var maxTotal = 0;
    for (i = 0; i < totals.length; i++) {
      if (totals[i] > maxTotal) maxTotal = totals[i];
    }
    var scale = niceScale(maxTotal, 3);

    function yFor(value) {
      return plotBottom - (value / scale.max) * plotHeight;
    }

    var svg = createChartSvg('uc-bars', width, height, aria);
    root.appendChild(svg);

    for (i = 0; i < scale.values.length; i++) {
      var tick = scale.values[i];
      var tickY = yFor(tick);
      var gridLine = createSvgNode('line', tick === 0 ? 'uc-grid-line uc-grid-line--baseline' : 'uc-grid-line');
      gridLine.setAttribute('x1', svgNumber(plotLeft));
      gridLine.setAttribute('x2', svgNumber(plotRight));
      gridLine.setAttribute('y1', svgNumber(tickY));
      gridLine.setAttribute('y2', svgNumber(tickY));
      svg.appendChild(gridLine);
      svg.appendChild(createSvgText(
        'uc-axis-label uc-axis-label--y',
        plotLeft - 10,
        tickY + 4,
        formatValue(tick, formatter),
        'end'
      ));
    }

    var bandWidth = plotWidth / labels.length;
    var maxXLabels = width < 420 ? 5 : (width < 540 ? 6 : 7);
    var labelStep = Math.max(1, Math.ceil(labels.length / maxXLabels));
    var tickIndexes = [];
    for (i = 0; i < labels.length; i += labelStep) tickIndexes.push(i);
    var lastLabelIndex = labels.length - 1;
    if (tickIndexes[tickIndexes.length - 1] !== lastLabelIndex) {
      if (tickIndexes.length === 1) tickIndexes.push(lastLabelIndex);
      else tickIndexes[tickIndexes.length - 1] = lastLabelIndex;
    }

    for (i = 0; i < tickIndexes.length; i++) {
      var labelIndex = tickIndexes[i];
      var labelX = plotLeft + bandWidth * labelIndex + bandWidth / 2;
      var labelAnchor = 'middle';
      if (labelX < plotLeft + 26) labelAnchor = 'start';
      else if (labelX > plotRight - 26) labelAnchor = 'end';
      svg.appendChild(createSvgText(
        'uc-axis-label uc-axis-label--x',
        labelX,
        plotBottom + 18,
        labels[labelIndex],
        labelAnchor
      ));
    }

    var hoverBand = createSvgNode('rect', 'uc-bar-band');
    hoverBand.setAttribute('x', svgNumber(plotLeft));
    hoverBand.setAttribute('y', svgNumber(plotTop));
    hoverBand.setAttribute('width', svgNumber(bandWidth));
    hoverBand.setAttribute('height', svgNumber(plotHeight));
    hoverBand.setAttribute('rx', '6');
    svg.appendChild(hoverBand);

    var barsGroup = createSvgNode('g', 'uc-bars-series');
    svg.appendChild(barsGroup);
    var barGroups = [];

    for (i = 0; i < labels.length; i++) {
      var gap = Math.min(10, Math.max(2, bandWidth * 0.26));
      var barWidth = Math.max(1, Math.min(36, bandWidth - gap));
      var barX = plotLeft + bandWidth * i + (bandWidth - barWidth) / 2;
      var runningTotal = 0;
      var topIndex = -1;
      for (j = 0; j < series.length; j++) {
        if (series[j].values[i] > 0) topIndex = j;
      }

      /* One group per label, even when the whole column is zero. */
      var barGroup = createSvgNode('g', 'uc-bar');
      for (j = 0; j < series.length; j++) {
        var segmentValue = series[j].values[i];
        if (segmentValue <= 0) continue;
        var yBottom = yFor(runningTotal);
        var yTop = yFor(runningTotal + segmentValue);
        var segmentHeight = yBottom - yTop;
        if (segmentHeight > 0) {
          var shape;
          if (j === topIndex) {
            shape = createSvgNode('path', 'uc-bar-segment uc-bar-segment--top');
            shape.setAttribute('d', topRoundedPath(barX, yTop, barWidth, segmentHeight, 3.5));
          } else {
            shape = createSvgNode('rect', 'uc-bar-segment');
            shape.setAttribute('x', svgNumber(barX));
            shape.setAttribute('y', svgNumber(yTop));
            shape.setAttribute('width', svgNumber(barWidth));
            shape.setAttribute('height', svgNumber(segmentHeight));
          }
          shape.setAttribute('fill', series[j].color);
          barGroup.appendChild(shape);
        }
        runningTotal += segmentValue;
      }
      barsGroup.appendChild(barGroup);
      barGroups.push(barGroup);
    }

    /*
     * A transparent hit band per column makes the whole day hoverable,
     * including its x-axis label. Activation dims the other columns, shows a
     * subtle column band and anchors the tooltip above the stack.
     */
    var hitGroup = createSvgNode('g', 'uc-bar-hits');
    hitGroup.setAttribute('aria-hidden', 'true');
    svg.appendChild(hitGroup);
    var interactionItems = [];
    for (i = 0; i < labels.length; i++) {
      (function (index, barGroup) {
        var bandX = plotLeft + bandWidth * index;
        var hit = createSvgNode('rect', 'uc-bar-hit');
        hit.setAttribute('x', svgNumber(bandX));
        hit.setAttribute('y', svgNumber(plotTop - 6));
        hit.setAttribute('width', svgNumber(bandWidth));
        hit.setAttribute('height', svgNumber(plotHeight + 30));
        hit.setAttribute('rx', '6');
        hitGroup.appendChild(hit);
        interactionItems.push({
          element: hit,
          details: function () {
            var rows = [];
            for (var s = 0; s < series.length; s++) {
              rows.push({
                label: series[s].name,
                value: formatValue(series[s].values[index], formatter),
                share: percentText(series[s].values[index], totals[index]),
                color: series[s].color
              });
            }
            return {
              title: labels[index],
              heroLabel: totalLabel,
              value: formatValue(totals[index], formatter),
              rows: rows
            };
          },
          anchor: function () {
            /* A point at the top of the stack: the tooltip sits above it and
               flips below the same point near the viewport edge. */
            var topY = yFor(totals[index]);
            return svgAnchorRect(svg, bandX, topY, bandWidth, 0, width, height);
          },
          setActive: function (active) {
            barGroup.classList.toggle('is-active', active);
            svg.classList.toggle('uc-is-hovering', active);
            if (active) {
              hoverBand.setAttribute('x', svgNumber(bandX));
              hoverBand.setAttribute('width', svgNumber(bandWidth));
              hoverBand.classList.add('is-active');
            } else {
              hoverBand.classList.remove('is-active');
            }
          }
        });
      })(i, barGroups[i]);
    }

    var hiddenList = createHiddenList();
    for (i = 0; i < labels.length; i++) {
      var rowParts = [];
      for (j = 0; j < series.length; j++) {
        rowParts.push(series[j].name + ' ' + formatValue(series[j].values[i], formatter));
      }
      appendHiddenItem(hiddenList, labels[i], rowParts.join(', '));
    }
    root.appendChild(hiddenList);

    if (options.legend !== false && series.length) {
      var legendEntries = [];
      for (i = 0; i < series.length; i++) {
        legendEntries.push({
          label: series[i].name,
          color: series[i].color,
          value: formatValue(series[i].total, formatter)
        });
      }
      root.appendChild(createLegend('uc-legend--series', legendEntries));
    }

    createChartInteraction(root, interactionItems, {
      label: aria,
      placement: 'top'
    });

    observeResize(container, function () {
      stackedBars(container, options);
    });
  }

  /* ------------------------------------------------------------------ *
   * Donut
   * ------------------------------------------------------------------ */

  function donut(container, options) {
    if (!isContainer(container)) return;
    disconnectResize(container);
    hideTooltip();
    options = options || {};
    var formatter = typeof options.formatter === 'function' ? options.formatter : null;

    var rawSegments = Array.isArray(options.segments) ? options.segments : [];
    var segments = [];
    var total = 0;
    var positiveSegments = 0;
    var i;
    for (i = 0; i < rawSegments.length; i++) {
      var raw = rawSegments[i] || {};
      var value = toNumber(raw.value);
      var fallbackColor = i === 0 ? ACCENT : (i === 1 ? ACCENT_TEXT : PALETTE[i % PALETTE.length]);
      segments.push({
        label: labelOf(raw.label, 'Segment ' + (i + 1)),
        value: value,
        color: safeColor(raw.color, fallbackColor)
      });
      total += value;
      if (value > 0) positiveSegments += 1;
    }

    var emptyLabel = labelOf(options.emptyText, DEFAULT_EMPTY);
    var aria = labelOf(options.ariaLabel, '');
    if (!aria) {
      if (total > 0) {
        aria = 'Usage breakdown. Total ' + formatValue(total, formatter) + ' across ' +
          segments.length + (segments.length === 1 ? ' segment.' : ' segments.');
        var largest = segments[0];
        for (i = 1; i < segments.length; i++) {
          if (segments[i].value > largest.value) largest = segments[i];
        }
        if (largest.value > 0) {
          aria += ' Largest: ' + largest.label + ', ' + percentText(largest.value, total) + '.';
        }
      } else {
        aria = 'Usage breakdown. ' + emptyLabel;
      }
    }

    var root = createRoot(container, 'uc-root--donut');
    var ringWrap = createHtml('div', 'uc-donut');
    var svg = createChartSvg('uc-donut-svg', 200, 200, aria);
    ringWrap.appendChild(svg);
    root.appendChild(ringWrap);

    var center = 100;
    var radius = 78;
    var strokeWidth = 22;
    var circumference = 2 * Math.PI * radius;

    var track = createSvgNode('circle', 'uc-donut-track');
    track.setAttribute('cx', String(center));
    track.setAttribute('cy', String(center));
    track.setAttribute('r', String(radius));
    track.setAttribute('fill', 'none');
    track.setAttribute('stroke-width', String(strokeWidth));
    svg.appendChild(track);

    var segmentGroup = createSvgNode('g', 'uc-donut-segments');
    segmentGroup.setAttribute('transform', 'rotate(-90 100 100)');
    svg.appendChild(segmentGroup);

    var cumulative = 0;
    var gap = positiveSegments > 1 ? 4 : 0;
    var arcRecords = [];
    for (i = 0; i < segments.length; i++) {
      var segment = segments[i];
      var segmentLength = total > 0 ? (segment.value / total) * circumference : 0;
      if (segmentLength <= 0) continue;
      var segmentGap = Math.min(gap, segmentLength * 0.4);
      var visibleLength = segmentLength - segmentGap;
      if (visibleLength > 0) {
        var start = cumulative + segmentGap / 2;
        var arc = createSvgNode('circle', 'uc-donut-segment');
        arc.setAttribute('cx', String(center));
        arc.setAttribute('cy', String(center));
        arc.setAttribute('r', String(radius));
        arc.setAttribute('fill', 'none');
        arc.setAttribute('stroke', segment.color);
        arc.setAttribute('stroke-width', String(strokeWidth));
        arc.setAttribute('stroke-linecap', 'butt');
        arc.setAttribute('stroke-dasharray', svgNumber(visibleLength) + ' ' + svgNumber(circumference));
        arc.setAttribute('stroke-dashoffset', svgNumber(-start));
        segmentGroup.appendChild(arc);
        arcRecords.push({ arc: arc, segment: segment, start: start, length: visibleLength });
      }
      cumulative += segmentLength;
    }

    /*
     * Invisible, slightly wider arcs make the thin ring easier to hit and
     * leave the painted arc free to dim while a sibling is hovered.
     */
    var donutHits = createSvgNode('g', 'uc-donut-hits');
    donutHits.setAttribute('aria-hidden', 'true');
    segmentGroup.appendChild(donutHits);
    for (i = 0; i < arcRecords.length; i++) {
      (function (record) {
        var hit = createSvgNode('circle', 'uc-donut-hit');
        hit.setAttribute('cx', String(center));
        hit.setAttribute('cy', String(center));
        hit.setAttribute('r', String(radius));
        hit.setAttribute('fill', 'none');
        hit.setAttribute('stroke-width', String(strokeWidth + 12));
        hit.setAttribute('stroke-dasharray', svgNumber(record.length) + ' ' + svgNumber(circumference));
        hit.setAttribute('stroke-dashoffset', svgNumber(-record.start));
        donutHits.appendChild(hit);
        record.hit = hit;
      })(arcRecords[i]);
    }

    function donutValueClass(valueText) {
      var valueClass = 'uc-donut-value';
      if (valueText.length > 13) valueClass += ' uc-donut-value--tiny';
      else if (valueText.length > 8) valueClass += ' uc-donut-value--small';
      else if (valueText.length > 5) valueClass += ' uc-donut-value--medium';
      return valueClass;
    }

    function arcMidAngle(record) {
      return ((record.start + record.length / 2) / circumference) * Math.PI * 2 - Math.PI / 2;
    }

    function arcAnchor(record) {
      var angle = arcMidAngle(record);
      var x = center + Math.cos(angle) * radius;
      var y = center + Math.sin(angle) * radius;
      return svgAnchorRect(svg, x, y, 0, 0, 200, 200);
    }

    function arcPlacement(record) {
      var angle = arcMidAngle(record);
      var cos = Math.cos(angle);
      var sin = Math.sin(angle);
      if (Math.abs(cos) < 0.35) return sin < 0 ? 'top' : 'bottom';
      return cos > 0 ? 'right' : 'left';
    }

    var centerValueText = total > 0
      ? (options.centerValue !== null && options.centerValue !== undefined && textOf(options.centerValue).replace(/^\s+|\s+$/g, '')
        ? textOf(options.centerValue)
        : formatValue(total, formatter))
      : '0';
    var centerLabelText = total > 0 ? labelOf(options.centerLabel, 'Total') : emptyLabel;
    var centerValue = createSvgText(donutValueClass(centerValueText), center, 92, centerValueText, 'middle');
    centerValue.setAttribute('dominant-baseline', 'central');
    svg.appendChild(centerValue);
    var centerLabel = createSvgText('uc-donut-label', center, 116, centerLabelText, 'middle');
    centerLabel.setAttribute('dominant-baseline', 'central');
    svg.appendChild(centerLabel);

    function setDonutCenter(valueText, labelText) {
      centerValue.textContent = valueText;
      centerValue.setAttribute('class', donutValueClass(valueText));
      centerLabel.textContent = labelText;
    }

    function resetDonutCenter() {
      setDonutCenter(centerValueText, centerLabelText);
    }

    var interactionItems = [];
    for (i = 0; i < arcRecords.length; i++) {
      (function (record) {
        interactionItems.push({
          element: record.hit,
          details: function () {
            return {
              title: record.segment.label,
              color: record.segment.color,
              value: formatValue(record.segment.value, formatter),
              foot: shareText(record.segment.value, total, options.percentOfTotal)
            };
          },
          anchor: function () {
            return arcAnchor(record);
          },
          placement: function () {
            return arcPlacement(record);
          },
          setActive: function (active) {
            svg.classList.toggle('uc-is-hovering', active);
            record.arc.classList.toggle('is-active', active);
            if (active) {
              setDonutCenter(formatValue(record.segment.value, formatter), record.segment.label);
            } else {
              resetDonutCenter();
            }
          }
        });
      })(arcRecords[i]);
    }

    if (segments.length) {
      var hiddenList = createHiddenList();
      for (i = 0; i < segments.length; i++) {
        appendHiddenItem(
          hiddenList,
          segments[i].label,
          formatValue(segments[i].value, formatter) + ' (' + percentText(segments[i].value, total) + ')'
        );
      }
      root.appendChild(hiddenList);
    }

    if (options.legend !== false && segments.length) {
      var legendEntries = [];
      for (i = 0; i < segments.length; i++) {
        var entryValue = formatValue(segments[i].value, formatter);
        if (total > 0) entryValue += ' \u00b7 ' + percentText(segments[i].value, total);
        legendEntries.push({
          label: segments[i].label,
          color: segments[i].color,
          value: entryValue
        });
      }
      root.appendChild(createLegend('uc-legend--donut', legendEntries));
    }

    createChartInteraction(root, interactionItems, {
      label: aria
    });
  }

  /* ------------------------------------------------------------------ *
   * Horizontal bars
   * ------------------------------------------------------------------ */

  function horizontalBars(container, options) {
    if (!isContainer(container)) return;
    disconnectResize(container);
    hideTooltip();
    options = options || {};
    var formatter = typeof options.formatter === 'function' ? options.formatter : null;

    var rawItems = Array.isArray(options.items) ? options.items : [];
    var items = [];
    var maxValue = 0;
    var totalValue = 0;
    var i;
    for (i = 0; i < rawItems.length; i++) {
      var raw = rawItems[i] || {};
      var value = toNumber(raw.value);
      var fallbackColor = i === 0 ? ACCENT : (i === 1 ? ACCENT_TEXT : PALETTE[i % PALETTE.length]);
      items.push({
        label: labelOf(raw.label, 'Item ' + (i + 1)),
        value: value,
        color: safeColor(raw.color, fallbackColor),
        detail: labelOf(raw.detail, ''),
        tooltipDetail: labelOf(raw.tooltipDetail, '')
      });
      totalValue += value;
      if (value > maxValue) maxValue = value;
    }

    if (!items.length || maxValue <= 0) {
      renderEmpty(container, options.emptyText);
      return;
    }

    var aria = labelOf(options.ariaLabel, '');
    if (!aria) {
      var topItem = items[0];
      for (i = 1; i < items.length; i++) {
        if (items[i].value > topItem.value) topItem = items[i];
      }
      aria = 'Usage by item. ' + items.length + (items.length === 1 ? ' entry.' : ' entries.') +
        ' Highest: ' + topItem.label + ', ' + formatValue(topItem.value, formatter) + '.';
    }

    var root = createRoot(container, 'uc-root--hbars');
    var list = createHtml('ul', 'uc-hbars');
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', aria);
    root.appendChild(list);

    var interactionItems = [];
    for (i = 0; i < items.length; i++) {
      (function (item) {
        var row = createHtml('li', 'uc-hbar');
        row.setAttribute('role', 'listitem');

        var head = createHtml('div', 'uc-hbar-head');
        var label = createHtml('span', 'uc-hbar-label');
        label.textContent = item.label;
        head.appendChild(label);

        var side = createHtml('span', 'uc-hbar-side');
        if (item.detail) {
          var detail = createHtml('span', 'uc-hbar-detail');
          detail.textContent = item.detail;
          side.appendChild(detail);
        }
        var valueText = createHtml('span', 'uc-hbar-value');
        valueText.textContent = formatValue(item.value, formatter);
        side.appendChild(valueText);
        head.appendChild(side);
        row.appendChild(head);

        var track = createHtml('div', 'uc-hbar-track');
        track.setAttribute('aria-hidden', 'true');
        var fill = null;
        if (item.value > 0) {
          fill = createHtml('div', 'uc-hbar-fill');
          fill.style.width = svgNumber((item.value / maxValue) * 100) + '%';
          fill.style.backgroundColor = item.color;
          track.appendChild(fill);
        }
        row.appendChild(track);

        interactionItems.push({
          element: row,
          details: function () {
            return {
              title: item.label,
              color: item.color,
              value: formatValue(item.value, formatter),
              detail: item.tooltipDetail || item.detail,
              foot: shareText(item.value, totalValue, options.percentOfTotal)
            };
          },
          anchor: function () {
            var rowRect = row.getBoundingClientRect();
            var endX = rowRect.left;
            if (fill) endX = fill.getBoundingClientRect().right;
            else if (track) endX = track.getBoundingClientRect().left;
            return {
              left: endX,
              right: endX,
              top: rowRect.top,
              bottom: rowRect.bottom,
              width: 0,
              height: rowRect.height
            };
          },
          setActive: function (active) {
            row.classList.toggle('is-active', active);
          }
        });

        list.appendChild(row);
      })(items[i]);
    }

    createChartInteraction(root, interactionItems, {
      label: aria,
      placement: 'top'
    });
  }

  /* ------------------------------------------------------------------ *
   * Contribution calendar
   * ------------------------------------------------------------------ */

  var DAY_MS = 24 * 60 * 60 * 1000;
  var HEAT_WEEKS = 53;

  /* Tooltip swatches live on <body>, outside the chart root, so they mix the
     app-wide theme tokens rather than the chart-local --uc-* aliases. */
  var HEAT_SWATCHES = [
    'color-mix(in srgb, var(--nav-border, rgba(127, 127, 127, 0.22)) 70%, var(--bg, transparent))',
    'color-mix(in srgb, var(--accent, #d96334) 24%, var(--bg, transparent))',
    'color-mix(in srgb, var(--accent, #d96334) 46%, var(--bg, transparent))',
    'color-mix(in srgb, var(--accent, #d96334) 70%, var(--bg, transparent))',
    'var(--accent, #d96334)'
  ];

  function parseDayKey(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(textOf(value));
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date;
  }

  function dayKeyOf(date) {
    return date.toISOString().slice(0, 10);
  }

  function formatDayLabel(date) {
    try {
      return date.toLocaleDateString([], {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC'
      });
    } catch (error) {
      return dayKeyOf(date);
    }
  }

  function formatMonthLabel(date) {
    try {
      return date.toLocaleDateString([], { month: 'short', timeZone: 'UTC' });
    } catch (error) {
      return '';
    }
  }

  function formatWeekdayLabel(date) {
    try {
      return date.toLocaleDateString([], { weekday: 'short', timeZone: 'UTC' });
    } catch (error) {
      return '';
    }
  }

  /*
   * A year of daily values as a GitHub-style calendar: one column per week
   * (Sunday first), one row per weekday, shaded by value using quartiles of
   * the active days so a single outlier does not flatten the whole year. Only
   * days up to the latest supplied date are drawn, so the current week ends
   * at "today" instead of showing future cells.
   */
  function contributionGraph(container, options) {
    if (!isContainer(container)) return;
    disconnectResize(container);
    hideTooltip();
    options = options || {};
    var formatter = typeof options.formatter === 'function' ? options.formatter : null;
    var unitLabel = labelOf(options.unitLabel, '');
    var noValueText = labelOf(options.noValueText, '');
    var lessLabel = labelOf(options.lessLabel, 'Less');
    var moreLabel = labelOf(options.moreLabel, 'More');

    var rawDays = Array.isArray(options.days) ? options.days : [];
    var byDate = Object.create(null);
    var i;
    for (i = 0; i < rawDays.length; i++) {
      var raw = rawDays[i] || {};
      var parsed = parseDayKey(raw.date);
      if (!parsed) continue;
      byDate[dayKeyOf(parsed)] = {
        date: parsed,
        value: toNumber(raw.value),
        detail: labelOf(raw.detail, '')
      };
    }

    var keys = Object.keys(byDate).sort();
    if (!keys.length) {
      renderEmpty(container, options.emptyText);
      return;
    }

    var end = byDate[keys[keys.length - 1]].date;
    /* End on the current week: begin on the Sunday 52 weeks back. */
    var start = new Date(end.getTime());
    start.setUTCDate(start.getUTCDate() - (52 * 7 + end.getUTCDay()));

    var weeks = [];
    for (i = 0; i < HEAT_WEEKS; i++) weeks.push(new Array(7));
    var monthLabels = [];
    var activeDays = 0;
    var total = 0;
    var positiveValues = [];
    var lastMonth = -1;
    var lastLabelWeek = -4;

    for (var offset = 0; offset <= 370; offset++) {
      var date = new Date(start.getTime() + offset * DAY_MS);
      if (date > end) break;
      var key = dayKeyOf(date);
      var record = byDate[key];
      var value = record ? record.value : 0;
      var week = Math.floor(offset / 7);
      weeks[week][date.getUTCDay()] = {
        date: date,
        value: value,
        detail: record ? record.detail : ''
      };
      total += value;
      if (value > 0) {
        activeDays += 1;
        positiveValues.push(value);
      }
      var month = date.getUTCMonth();
      if (month !== lastMonth) {
        lastMonth = month;
        if (week - lastLabelWeek >= 3) {
          monthLabels.push({ week: week, date: date });
          lastLabelWeek = week;
        }
      }
    }

    positiveValues.sort(function (a, b) { return a - b; });
    function threshold(share) {
      if (!positiveValues.length) return 0;
      return positiveValues[Math.floor((positiveValues.length - 1) * share)];
    }
    var t1 = threshold(0.25);
    var t2 = threshold(0.5);
    var t3 = threshold(0.75);

    function levelFor(value) {
      if (!(value > 0)) return 0;
      if (value <= t1) return 1;
      if (value <= t2) return 2;
      if (value <= t3) return 3;
      return 4;
    }

    var aria = labelOf(options.ariaLabel, '');
    if (aria) {
      aria = aria.split('{days}').join(String(activeDays));
      aria = aria.split('{total}').join(formatValue(total, formatter));
    } else {
      aria = 'Activity calendar. ' + activeDays +
        (activeDays === 1 ? ' active day' : ' active days') + ', ' +
        formatValue(total, formatter) + (unitLabel ? ' ' + unitLabel : '') + ' total.';
    }

    var root = createRoot(container, 'uc-root--heatmap');
    var available = Math.max(180, chartWidth(root) - 36);
    var gap = 3;
    var plotLeft = 28;
    var paddingTop = 20;
    var cell = Math.floor((available - (HEAT_WEEKS - 1) * gap) / HEAT_WEEKS);
    cell = Math.max(7, Math.min(12, cell));
    var gridWidth = HEAT_WEEKS * cell + (HEAT_WEEKS - 1) * gap;
    var width = plotLeft + gridWidth + 6;
    var height = paddingTop + 7 * cell + 6 * gap;
    var svg = createChartSvg('uc-heatmap', width, height, aria);
    svg.style.width = width + 'px';
    root.style.maxWidth = width + 'px';
    root.style.margin = '0 auto';
    root.appendChild(svg);

    for (i = 0; i < monthLabels.length; i++) {
      var monthLabel = formatMonthLabel(monthLabels[i].date);
      if (!monthLabel) continue;
      var labelX = plotLeft + monthLabels[i].week * (cell + gap);
      var anchor = 'start';
      if (labelX > width - 28) {
        labelX = width - 4;
        anchor = 'end';
      }
      svg.appendChild(createSvgText(
        'uc-heat-month-label',
        labelX,
        paddingTop - 6,
        monthLabel,
        anchor
      ));
    }

    var weekdayRows = [1, 3, 5];
    for (i = 0; i < weekdayRows.length; i++) {
      var rowIndex = weekdayRows[i];
      var sample = null;
      for (var w = 0; w < HEAT_WEEKS && !sample; w++) sample = weeks[w][rowIndex];
      if (!sample) continue;
      svg.appendChild(createSvgText(
        'uc-heat-day-label',
        plotLeft - 8,
        paddingTop + rowIndex * (cell + gap) + cell / 2 + 4,
        formatWeekdayLabel(sample.date),
        'end'
      ));
    }

    var cellGroup = createSvgNode('g', 'uc-heat-cells');
    var hitGroup = createSvgNode('g', 'uc-heat-hits');
    hitGroup.setAttribute('aria-hidden', 'true');
    svg.appendChild(cellGroup);
    svg.appendChild(hitGroup);

    var interactionItems = [];
    var hiddenList = createHiddenList();
    for (var weekIndex = 0; weekIndex < HEAT_WEEKS; weekIndex++) {
      for (var dayRow = 0; dayRow < 7; dayRow++) {
        var day = weeks[weekIndex][dayRow];
        if (!day) continue;
        var level = levelFor(day.value);
        var dayX = plotLeft + weekIndex * (cell + gap);
        var dayY = paddingTop + dayRow * (cell + gap);
        var radius = Math.max(1.5, cell * 0.2);

        var rect = createSvgNode('rect', 'uc-heat-cell uc-heat-cell--l' + level);
        rect.setAttribute('x', svgNumber(dayX));
        rect.setAttribute('y', svgNumber(dayY));
        rect.setAttribute('width', svgNumber(cell));
        rect.setAttribute('height', svgNumber(cell));
        rect.setAttribute('rx', svgNumber(radius));
        cellGroup.appendChild(rect);

        var hit = createSvgNode('rect', 'uc-heat-hit');
        hit.setAttribute('x', svgNumber(dayX));
        hit.setAttribute('y', svgNumber(dayY));
        hit.setAttribute('width', svgNumber(cell));
        hit.setAttribute('height', svgNumber(cell));
        hit.setAttribute('rx', svgNumber(radius));
        hitGroup.appendChild(hit);

        (function (dayRecord, cellRect, cellX, cellY, dayLevel) {
          interactionItems.push({
            element: hit,
            details: function () {
              var details = {
                title: formatDayLabel(dayRecord.date),
                color: dayRecord.value > 0 ? HEAT_SWATCHES[dayLevel] : ''
              };
              if (dayRecord.value > 0) {
                details.heroLabel = unitLabel;
                details.value = formatValue(dayRecord.value, formatter);
              } else {
                details.value = noValueText || formatValue(0, formatter);
                if (!noValueText && unitLabel) details.heroLabel = unitLabel;
              }
              if (dayRecord.detail) details.detail = dayRecord.detail;
              return details;
            },
            anchor: function () {
              return svgAnchorRect(svg, cellX, cellY, cell, cell, width, height);
            },
            setActive: function (active) {
              cellRect.classList.toggle('is-active', active);
              svg.classList.toggle('uc-is-hovering', active);
            }
          });
        })(day, rect, dayX, dayY, level);

        if (day.value > 0) {
          appendHiddenItem(
            hiddenList,
            formatDayLabel(day.date),
            formatValue(day.value, formatter) + (unitLabel ? ' ' + unitLabel : '')
          );
        }
      }
    }
    root.appendChild(hiddenList);

    if (options.legend !== false) {
      var legend = createHtml('div', 'uc-heat-legend');
      var less = createHtml('span', 'uc-heat-legend-label');
      less.textContent = lessLabel;
      legend.appendChild(less);
      for (i = 0; i < HEAT_SWATCHES.length; i++) {
        var swatch = createHtml('span', 'uc-heat-legend-swatch uc-heat-legend-swatch--l' + i);
        swatch.setAttribute('aria-hidden', 'true');
        legend.appendChild(swatch);
      }
      var more = createHtml('span', 'uc-heat-legend-label');
      more.textContent = moreLabel;
      legend.appendChild(more);
      root.appendChild(legend);
    }

    createChartInteraction(root, interactionItems, {
      label: aria,
      placement: 'top'
    });

    observeResize(container, function () {
      contributionGraph(container, options);
    });
  }

  window.InitiumCharts = {
    stackedBars: stackedBars,
    donut: donut,
    horizontalBars: horizontalBars,
    contributionGraph: contributionGraph
  };
})();
