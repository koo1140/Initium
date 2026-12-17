/*
 * Browser-tab favicon.
 *
 * Pages link /images/favicon.svg (the light-theme badge) for the first paint.
 * This script keeps the live <link rel="icon"> in step with the active theme
 * and swaps in animated SVG frames while the assistant is generating a reply.
 * Browsers do not animate SMIL inside SVG favicons consistently, so the spin
 * is driven by updating the icon href with small pre-rendered SVG frames.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var HALF_PI = Math.PI / 2;
  var SPIN_PERIOD = 1800;
  var FRAME_INTERVAL = 60;

  var PALETTES = {
    light: { background: '#ECECEC', dot: '#202020' },
    dark: { background: '#141414', dot: '#F3F1EC' }
  };

  // The static ring dots match the in-app brand mark (viewBox 0 0 40 40).
  var RING_RADIUS = 15;
  var RING_DOT_RADIUS = 2.8;
  var CENTER_DOT_RADIUS = 4;

  var link = document.querySelector('link[rel~="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    (document.head || document.documentElement).appendChild(link);
  }
  link.setAttribute('type', 'image/svg+xml');

  var generating = false;
  var frameId = 0;
  var startedAt = 0;
  var lastPaint = 0;
  var motionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  function currentPalette() {
    return document.documentElement.getAttribute('data-theme') === 'dark'
      ? PALETTES.dark
      : PALETTES.light;
  }

  function reduceMotionEnabled() {
    if (document.documentElement.getAttribute('data-reduce-motion') === 'true') return true;
    return Boolean(motionQuery && motionQuery.matches);
  }

  function circleMarkup(cx, cy, radius, opacity) {
    var markup = '<circle cx="' + cx.toFixed(2) + '" cy="' + cy.toFixed(2) + '" r="' + radius.toFixed(2) + '"';
    if (opacity != null) markup += ' opacity="' + opacity.toFixed(2) + '"';
    return markup + '/>';
  }

  // While generating, the ring dots travel around the centre and fade with
  // their angle on screen, so the mark reads as a spinner even though the
  // static ring is rotationally symmetric.
  function buildSvg(palette, spinning, elapsed) {
    var dots = '';
    var centerRadius = CENTER_DOT_RADIUS;
    var i;
    var angle;

    if (spinning) {
      var rotation = ((elapsed % SPIN_PERIOD) / SPIN_PERIOD) * TAU;
      centerRadius = CENTER_DOT_RADIUS * 0.62;
      for (i = 0; i < 8; i++) {
        angle = -HALF_PI + i * (TAU / 8) + rotation;
        var weight = 0.5 + 0.5 * Math.cos(angle + HALF_PI);
        var radius = RING_DOT_RADIUS * (0.62 + 0.62 * weight);
        var opacity = 0.35 + 0.65 * weight;
        dots += circleMarkup(
          20 + RING_RADIUS * Math.cos(angle),
          20 + RING_RADIUS * Math.sin(angle),
          radius,
          opacity
        );
      }
    } else {
      dots = circleMarkup(20, 5, RING_DOT_RADIUS, null) +
        circleMarkup(30.6, 9.4, RING_DOT_RADIUS, null) +
        circleMarkup(35, 20, RING_DOT_RADIUS, null) +
        circleMarkup(30.6, 30.6, RING_DOT_RADIUS, null) +
        circleMarkup(20, 35, RING_DOT_RADIUS, null) +
        circleMarkup(9.4, 30.6, RING_DOT_RADIUS, null) +
        circleMarkup(5, 20, RING_DOT_RADIUS, null) +
        circleMarkup(9.4, 9.4, RING_DOT_RADIUS, null);
    }

    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">' +
      '<rect width="40" height="40" rx="8" fill="' + palette.background + '"/>' +
      '<g fill="' + palette.dot + '">' +
      circleMarkup(20, 20, centerRadius, null) +
      dots +
      '</g></svg>';
  }

  function applyFrame(elapsed) {
    var spinning = generating && !reduceMotionEnabled();
    var svg = buildSvg(currentPalette(), spinning, elapsed || 0);
    link.setAttribute('href', 'data:image/svg+xml,' + encodeURIComponent(svg));
  }

  function tick(now) {
    frameId = 0;
    if (!generating || reduceMotionEnabled()) {
      applyFrame(0);
      return;
    }
    if (!startedAt) startedAt = now;
    if (now - lastPaint >= FRAME_INTERVAL) {
      lastPaint = now;
      applyFrame(now - startedAt);
    }
    frameId = requestAnimationFrame(tick);
  }

  function syncLoop() {
    if (frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
    startedAt = 0;
    lastPaint = 0;
    applyFrame(0);
    if (generating && !reduceMotionEnabled()) {
      frameId = requestAnimationFrame(tick);
    }
  }

  function setGenerating(active) {
    active = Boolean(active);
    if (active === generating) return;
    generating = active;
    syncLoop();
  }

  if (typeof MutationObserver === 'function') {
    new MutationObserver(function () {
      // A running loop repaints with the new palette on its next frame; only
      // paused/static icons need an immediate repaint.
      if (frameId) return;
      syncLoop();
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-reduce-motion']
    });
  }

  if (motionQuery) {
    if (motionQuery.addEventListener) {
      motionQuery.addEventListener('change', function () { syncLoop(); });
    } else if (motionQuery.addListener) {
      motionQuery.addListener(function () { syncLoop(); });
    }
  }

  window.initiumFavicon = {
    setGenerating: setGenerating,
    refresh: syncLoop
  };

  syncLoop();
})();
