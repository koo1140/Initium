/*
 * Empty-state cosmos.
 *
 * The canvas is the standalone Cosmos scene, filling the chat pane behind the
 * welcome copy instead of the viewport: a golden comet runs once along a cubic
 * arc whose ends sit outside the pane, leaving dust, motes, clouds and stars
 * behind it before the field settles into breathing. CSS owns the backdrop; the
 * canvas switches between the dark theme's luminous gold and the light theme's
 * inverted grayscale.
 *
 * .chat-wrap.has-messages marks the pane as owned by a conversation. The
 * scene fades out then, and a new chat restarts the reveal from the first
 * spark. Reduced motion paints one settled frame and never starts the loop.
 */
(function () {
  'use strict';

  var CURVE = [
    [-0.10, 1.10],
    [0.16, 0.28],
    [0.55, 0.02],
    [1.12, 0.10]
  ];
  var REVEAL_SECONDS = 6.5;
  var TAU = Math.PI * 2;

  var motionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  var sprites = {};
  var marks = [];
  var resizeFrame = 0;
  var pane = document.querySelector('.chat-wrap');

  // The scene has two palettes. The dark theme keeps the standalone scene's
  // luminous gold; the light theme is its grayscale inverse - the same arc as
  // graphite dust over a pale, softly shaded pane. The canvas compositing mode
  // changes too: additive light works over darkness, while the inverted field
  // needs normal coverage so its dark marks stay readable on a light surface.
  var PALETTES = {
    dark: {
      composite: 'lighter',
      backgroundStar: '#fff1c8',
      backgroundStarAlpha: 1,
      dust: ['255,250,225', '255,230,140', '255,200,90', '255,240,180', '255,175,70'],
      dustAlpha: 1,
      cloudAlpha: 1,
      starLine: '#ffe3a0',
      starLineAlpha: 1,
      flare: '255,255,255',
      flareSoft: '255,215,130',
      starCore: '#fff',
      sprites: [
        [255, 190, 60],
        [255, 222, 110],
        [255, 150, 50],
        [255, 236, 160],
        [255, 248, 220],
        [255, 125, 85]
      ]
    },
    light: {
      composite: 'source-over',
      backgroundStar: '#777777',
      backgroundStarAlpha: 0.55,
      dust: ['96,96,96', '124,124,124', '150,150,150', '78,78,78', '112,112,112'],
      dustAlpha: 0.85,
      cloudAlpha: 0.8,
      starLine: '#8a8a8a',
      starLineAlpha: 0.8,
      flare: '88,88,88',
      flareSoft: '130,130,130',
      starCore: '#2f2f2f',
      sprites: [
        [175, 175, 175],
        [195, 195, 195],
        [160, 160, 160],
        [205, 205, 205],
        [85, 85, 85],
        [170, 170, 170]
      ]
    }
  };

  var resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(function () { scheduleRebuild(); })
    : null;

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function randomBell() {
    return (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
  }

  function curvePoint(t) {
    var u = 1 - t;
    var a = u * u * u;
    var b = 3 * u * u * t;
    var c = 3 * u * t * t;
    var d = t * t * t;
    return [
      a * CURVE[0][0] + b * CURVE[1][0] + c * CURVE[2][0] + d * CURVE[3][0],
      a * CURVE[0][1] + b * CURVE[1][1] + c * CURVE[2][1] + d * CURVE[3][1]
    ];
  }

  function curveTangent(t) {
    var u = 1 - t;
    var basis = [3 * u * u, 6 * u * t, 3 * t * t];
    return [
      basis[0] * (CURVE[1][0] - CURVE[0][0]) +
        basis[1] * (CURVE[2][0] - CURVE[1][0]) +
        basis[2] * (CURVE[3][0] - CURVE[2][0]),
      basis[0] * (CURVE[1][1] - CURVE[0][1]) +
        basis[1] * (CURVE[2][1] - CURVE[1][1]) +
        basis[2] * (CURVE[3][1] - CURVE[2][1])
    ];
  }

  // The cloud of dust is widest mid-flight and pinches at both ends. Both
  // ends are parked beyond the pane, so the trail is cropped by the edges
  // and reads as a fragment of a longer arc.
  function laneWidth(t, size) {
    return size * (0.025 + 0.11 * Math.pow(Math.sin(Math.PI * clamp(t, 0, 1)), 0.8));
  }

  // Walk the curve at t and step sideways by offset. The returned nx/ny is the
  // unit normal, used later to let each speck drift across the lane.
  function place(t, offset, width, height, size) {
    var point = curvePoint(t);
    var tangent = curveTangent(t);
    var dx = tangent[0] * width;
    var dy = tangent[1] * height;
    var length = Math.sqrt(dx * dx + dy * dy) || 1;

    dx /= length;
    dy /= length;

    return {
      x: point[0] * width - dy * offset,
      y: point[1] * height + dx * offset,
      nx: -dy,
      ny: dx
    };
  }

  function makeSprite(r, g, b) {
    var size = 128;
    var canvas = document.createElement('canvas');
    var context;
    var gradient;

    canvas.width = size;
    canvas.height = size;
    context = canvas.getContext('2d');
    gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(' + r + ',' + g + ',' + b + ',1)');
    gradient.addColorStop(0.3, 'rgba(' + r + ',' + g + ',' + b + ',.35)');
    gradient.addColorStop(0.65, 'rgba(' + r + ',' + g + ',' + b + ',.08)');
    gradient.addColorStop(1, 'rgba(' + r + ',' + g + ',' + b + ',0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    return canvas;
  }

  function getSprites(theme) {
    var palette = PALETTES[theme] || PALETTES.dark;
    if (sprites[theme]) return sprites[theme];
    sprites[theme] = palette.sprites.map(function (color) {
      return makeSprite(color[0], color[1], color[2]);
    });
    return sprites[theme];
  }

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function seed(mark) {
    var width = mark.width;
    var height = mark.height;
    var size = mark.size;
    var density = clamp((width * height) / 900000, 0.6, 1.6);
    var count;
    var i;
    var t;
    var offset;
    var point;

    mark.dust = [];
    for (i = 0; i < 2600 * density; i++) {
      t = Math.random();
      offset = randomBell() * laneWidth(t, size) * (Math.random() < 0.2 ? 1.8 : 1);
      point = place(t, offset, width, height, size);
      mark.dust.push({
        t: t,
        x: point.x,
        y: point.y,
        nx: point.nx,
        ny: point.ny,
        r: 0.4 + Math.random() * Math.random() * 1.8,
        c: (Math.random() * 5) | 0,
        ph: Math.random() * TAU,
        sp: 0.5 + Math.random() * 2,
        dr: 2 + Math.random() * 8
      });
    }

    mark.motes = [];
    count = 150 * density;
    for (i = 0; i < count; i++) {
      t = Math.random();
      offset = randomBell() * laneWidth(t, size) * 1.3;
      point = place(t, offset, width, height, size);
      mark.motes.push({
        t: t,
        x: point.x,
        y: point.y,
        s: size * (0.012 + Math.random() * 0.03),
        ph: Math.random() * TAU,
        sp: 0.2 + Math.random() * 0.6,
        dr: 6 + Math.random() * 18
      });
    }

    mark.clouds = [];
    count = 46 * density;
    for (i = 0; i < count; i++) {
      t = Math.random();
      offset = randomBell() * laneWidth(t, size) * 0.9;
      point = place(t, offset, width, height, size);
      mark.clouds.push({
        t: t,
        x: point.x,
        y: point.y,
        s: size * (0.16 + Math.random() * 0.3),
        c: (Math.random() * 4) | 0,
        ph: Math.random() * TAU,
        sp: 0.15 + Math.random() * 0.3,
        a: 0.05 + Math.random() * 0.07
      });
    }

    mark.stars = [];
    count = 14;
    for (i = 0; i < count; i++) {
      t = 0.04 + 0.92 * (i + 0.5 * Math.random()) / count;
      point = place(t, randomBell() * laneWidth(t, size) * 0.5, width, height, size);
      mark.stars.push({
        t: t,
        x: point.x,
        y: point.y,
        r: size * (0.008 + Math.random() * 0.014),
        ph: Math.random() * TAU,
        sp: 1 + Math.random() * 1.5
      });
    }

    // A sparse field of fixed stars sits outside the comet's lane so the
    // backdrop still has depth after the reveal has passed.
    mark.bg = [];
    count = 260 * density;
    for (i = 0; i < count; i++) {
      mark.bg.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.3 + Math.random(),
        ph: Math.random() * TAU,
        sp: 0.6 + Math.random() * 2.5
      });
    }
  }

  function flare(context, x, y, length, alpha, palette) {
    var diagonal = length * 0.45;

    context.strokeStyle = 'rgba(' + palette.flare + ',' + alpha + ')';
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(x - length, y);
    context.lineTo(x + length, y);
    context.moveTo(x, y - length);
    context.lineTo(x, y + length);
    context.stroke();

    context.strokeStyle = 'rgba(' + palette.flareSoft + ',' + alpha * 0.5 + ')';
    context.beginPath();
    context.moveTo(x - diagonal, y - diagonal);
    context.lineTo(x + diagonal, y + diagonal);
    context.moveTo(x + diagonal, y - diagonal);
    context.lineTo(x - diagonal, y + diagonal);
    context.stroke();
  }

  function paint(mark, head, elapsed, time) {
    var context = mark.ctx;
    var width = mark.width;
    var height = mark.height;
    var size = mark.size;
    var palette = PALETTES[mark.theme] || PALETTES.dark;
    var spriteSheet = getSprites(mark.theme);
    var background = Math.min(1, elapsed / 2.5);
    var i;
    var item;
    var alpha;
    var pulse;
    var drawSize;
    var drift;
    var boost;
    var taper;

    context.clearRect(0, 0, width, height);
    context.globalCompositeOperation = palette.composite;

    for (i = 0; i < mark.bg.length; i++) {
      item = mark.bg[i];
      alpha = background * (0.25 + 0.5 * (0.5 + 0.5 * Math.sin(time * item.sp + item.ph)));
      context.globalAlpha = alpha * palette.backgroundStarAlpha;
      context.fillStyle = palette.backgroundStar;
      context.beginPath();
      context.arc(item.x, item.y, item.r, 0, TAU);
      context.fill();
    }

    for (i = 0; i < mark.clouds.length; i++) {
      item = mark.clouds[i];
      taper = Math.min(1, Math.max(0, (head - item.t) / 0.12));
      if (taper <= 0) continue;

      pulse = 0.75 + 0.25 * Math.sin(time * item.sp + item.ph);
      drawSize = item.s * (1 + 0.06 * Math.sin(time * item.sp * 0.7 + item.ph));
      drift = Math.sin(time * 0.1 + item.ph) * size * 0.012;
      boost = Math.cos(time * 0.08 + item.ph) * size * 0.012;
      context.globalAlpha = item.a * palette.cloudAlpha * taper * pulse * (1 + 1.5 * Math.exp(-(head - item.t) * 12));
      context.drawImage(
        spriteSheet[item.c],
        item.x + drift - drawSize / 2,
        item.y + boost - drawSize / 2,
        drawSize,
        drawSize
      );
    }

    for (i = 0; i < mark.motes.length; i++) {
      item = mark.motes[i];
      taper = Math.min(1, Math.max(0, (head - item.t) / 0.08));
      if (taper <= 0) continue;

      pulse = 0.5 + 0.5 * Math.sin(time * item.sp + item.ph);
      drift = Math.sin(time * 0.2 + item.ph) * item.dr;
      boost = Math.cos(time * 0.17 + item.ph) * item.dr * 0.6;
      drawSize = item.s * (0.8 + 0.5 * pulse);
      context.globalAlpha = taper * (0.12 + 0.38 * pulse) * (1 + 2 * Math.exp(-(head - item.t) * 15));
      context.drawImage(
        spriteSheet[5],
        item.x + drift - drawSize / 2,
        item.y + boost - drawSize / 2,
        drawSize,
        drawSize
      );
    }

    for (i = 0; i < mark.dust.length; i++) {
      item = mark.dust[i];
      taper = Math.min(1, Math.max(0, (head - item.t) / 0.05));
      if (taper <= 0) continue;

      pulse = 0.55 + 0.45 * Math.sin(time * item.sp + item.ph);
      boost = 1 + 2.5 * Math.exp(-(head - item.t) * 22);
      drift = Math.sin(time * 0.3 + item.ph) * item.dr;
      context.globalAlpha = Math.min(1, taper * pulse * 0.85 * boost) * palette.dustAlpha;
      context.fillStyle = 'rgb(' + palette.dust[item.c] + ')';
      context.beginPath();
      context.arc(
        item.x + item.nx * drift,
        item.y + item.ny * drift,
        item.r * (0.8 + 0.4 * boost * 0.3),
        0,
        TAU
      );
      context.fill();
    }

    context.lineWidth = 1;
    for (i = 0; i < mark.stars.length - 1; i++) {
      var current = mark.stars[i];
      var next = mark.stars[i + 1];
      var reveal = Math.min(1, Math.max(0, (head - next.t) / 0.08));
      if (reveal <= 0) continue;

      context.globalAlpha = reveal * palette.starLineAlpha * (0.18 + 0.08 * Math.sin(time * 0.8 + i));
      context.strokeStyle = palette.starLine;
      context.beginPath();
      context.moveTo(current.x, current.y);
      context.lineTo(next.x, next.y);
      context.stroke();

      if (i % 3 === 0 && i + 2 < mark.stars.length) {
        var skip = mark.stars[i + 2];
        context.globalAlpha *= 0.6;
        context.beginPath();
        context.moveTo(current.x, current.y);
        context.lineTo(skip.x, skip.y);
        context.stroke();
      }
    }

    for (i = 0; i < mark.stars.length; i++) {
      item = mark.stars[i];
      taper = Math.min(1, Math.max(0, (head - item.t) / 0.06));
      if (taper <= 0) continue;

      pulse = 0.7 + 0.3 * Math.sin(time * item.sp + item.ph);
      boost = 1 + 2 * Math.exp(-(head - item.t) * 10);
      drawSize = item.r * 9 * pulse * boost;
      context.globalAlpha = taper * 0.9;
      context.drawImage(
        spriteSheet[4],
        item.x - drawSize / 2,
        item.y - drawSize / 2,
        drawSize,
        drawSize
      );
      context.globalAlpha = taper * pulse;
      flare(context, item.x, item.y, item.r * 3.2 * pulse * boost, 0.9, palette);
      context.globalAlpha = taper;
      context.fillStyle = palette.starCore;
      context.beginPath();
      context.arc(item.x, item.y, item.r * 0.18, 0, TAU);
      context.fill();
    }

    // The comet head only exists while it is still travelling. Once the head
    // has passed every particle this glow would be a stationary sun.
    if (head < 1.06) {
      var point = place(head, 0, width, height, size);
      var fade = Math.min(1, (1.06 - head) * 8);
      drawSize = size * 0.28;
      context.globalAlpha = 0.55 * fade;
      context.drawImage(
        spriteSheet[4],
        point.x - drawSize / 2,
        point.y - drawSize / 2,
        drawSize,
        drawSize
      );
      context.globalAlpha = 0.4 * fade;
      context.drawImage(
        spriteSheet[1],
        point.x - drawSize,
        point.y - drawSize,
        drawSize * 2,
        drawSize * 2
      );
    }

    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  }

  function paintStill(mark) {
    paint(mark, 1.2, REVEAL_SECONDS, 0);
  }

  function cancelFrame(mark) {
    if (mark.frameId) cancelAnimationFrame(mark.frameId);
    mark.frameId = 0;
  }

  // The scene belongs to the empty state. While a conversation is open the
  // pane is hidden; the class watcher below stops and restarts the loop.
  function sceneVisible() {
    return !pane || !pane.classList.contains('has-messages');
  }

  function step(mark, now) {
    mark.frameId = 0;

    if (!mark.canvas.isConnected) {
      stopMark(mark);
      return;
    }

    if (!sceneVisible()) return;

    if (motionQuery && motionQuery.matches) {
      paintStill(mark);
      return;
    }

    var elapsed = Math.max(0, (now - mark.startedAt) / 1000);
    var progress = Math.min(1, elapsed / REVEAL_SECONDS);
    var head = 1.15 * (1 - Math.pow(1 - progress, 2.2));

    paint(mark, head, elapsed, now / 1000);
    mark.frameId = requestAnimationFrame(mark.step);
  }

  function ensureFrame(mark) {
    if (!sceneVisible()) return;
    if (motionQuery && motionQuery.matches) {
      paintStill(mark);
      return;
    }
    if (!mark.frameId) mark.frameId = requestAnimationFrame(mark.step);
  }

  function build(mark) {
    if (!mark.host.isConnected) {
      stopMark(mark);
      return;
    }

    var rect = mark.canvas.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var width = rect.width;
    var height = rect.height;

    if (width < 2 || height < 2) return;
    if (mark.width === width && mark.height === height && mark.dpr === dpr) return;

    mark.width = width;
    mark.height = height;
    mark.size = Math.min(width, height);
    mark.dpr = dpr;
    mark.canvas.width = Math.max(1, Math.round(width * dpr));
    mark.canvas.height = Math.max(1, Math.round(height * dpr));
    mark.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    seed(mark);

    if (!sceneVisible()) {
      cancelFrame(mark);
    } else if (motionQuery && motionQuery.matches) {
      cancelFrame(mark);
      paintStill(mark);
    } else {
      ensureFrame(mark);
    }
  }

  function stopMark(mark) {
    cancelFrame(mark);
    if (resizeObserver) resizeObserver.unobserve(mark.host);

    var index = marks.indexOf(mark);
    if (index !== -1) marks.splice(index, 1);
  }

  function scheduleRebuild() {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(function () {
      resizeFrame = 0;
      marks.slice().forEach(function (mark) {
        if (!mark.host.isConnected) {
          stopMark(mark);
          return;
        }
        build(mark);
      });
    });
  }

  function register(host) {
    if (!host || typeof host.querySelector !== 'function') return;

    var canvas = host.querySelector('canvas');
    if (!canvas) return;

    var context = canvas.getContext('2d');
    if (!context) return;

    var mark = {
      host: host,
      canvas: canvas,
      ctx: context,
      width: 0,
      height: 0,
      size: 0,
      dpr: 0,
      theme: currentTheme(),
      startedAt: performance.now(),
      frameId: 0,
      dust: [],
      motes: [],
      clouds: [],
      stars: [],
      bg: []
    };

    mark.step = function (now) { step(mark, now); };
    marks.push(mark);

    if (resizeObserver) resizeObserver.observe(host);
    build(mark);
  }

  function handleMotionChange() {
    marks.slice().forEach(function (mark) {
      if (!mark.host.isConnected) {
        stopMark(mark);
        return;
      }
      if (!sceneVisible()) {
        cancelFrame(mark);
        return;
      }
      if (motionQuery.matches) {
        cancelFrame(mark);
        paintStill(mark);
      } else {
        ensureFrame(mark);
      }
    });
  }

  // The stylesheet swaps the pane's backdrop by theme; the canvas has to swap
  // its palette too, so track data-theme directly. A running loop picks the
  // new colours up on its next frame; a still frame is repainted in place.
  function handleThemeChange() {
    var theme = currentTheme();
    marks.slice().forEach(function (mark) {
      if (!mark.host.isConnected) {
        stopMark(mark);
        return;
      }
      if (mark.theme === theme) return;
      mark.theme = theme;
      if (!sceneVisible()) return;
      if (motionQuery && motionQuery.matches) {
        paintStill(mark);
      } else {
        ensureFrame(mark);
      }
    });
  }

  if (motionQuery) {
    if (motionQuery.addEventListener) {
      motionQuery.addEventListener('change', handleMotionChange);
    } else if (motionQuery.addListener) {
      motionQuery.addListener(handleMotionChange);
    }
  }

  new MutationObserver(handleThemeChange).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme']
  });

  // ResizeObserver covers CSS breakpoint changes; the window listener is kept
  // for DPR moves (dragging the window between monitors) that do not resize
  // the element itself.
  window.addEventListener('resize', scheduleRebuild, { passive: true });

  document.querySelectorAll('.chat-cosmos').forEach(register);

  // The pane's class is the app's own empty/conversation switch. Watching it
  // keeps the scene off the clock while a chat is open and replays the reveal
  // when a new chat brings the empty state back.
  var paneVisible = sceneVisible();
  if (pane) {
    new MutationObserver(function () {
      var nextVisible = sceneVisible();
      if (nextVisible === paneVisible) return;
      paneVisible = nextVisible;

      marks.slice().forEach(function (mark) {
        if (!mark.host.isConnected) {
          stopMark(mark);
          return;
        }
        if (nextVisible) {
          mark.startedAt = performance.now();
          ensureFrame(mark);
        } else {
          cancelFrame(mark);
        }
      });
    }).observe(pane, { attributes: true, attributeFilter: ['class'] });
  }
})();
