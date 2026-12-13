/*
 * Empty-state cosmos.
 *
 * The canvas is a collisionless gravitational field behind the welcome copy.
 * Dust, motes, clouds and stars follow 3D orbits around a shared central mass;
 * CSS owns the backdrop while the canvas palette adapts to the current theme.
 *
 * .chat-wrap.has-messages marks the pane as owned by a conversation, pausing
 * the scene. Reduced motion paints one settled frame and never starts the loop.
 */
(function () {
  'use strict';

  var TAU = Math.PI * 2;
  var ORBIT_MU = 0.045;
  var ORBIT_STEP = 1 / 120;
  // The field stays centred and follows the pane's aspect ratio: the orbits
  // cover the same share of the width and height, so a tall phone pane fills
  // vertically instead of pooling around the middle.
  var SCENE_SCALE_X = 0.35;
  var SCENE_SCALE_Y = 0.5;

  var motionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  var sprites = {};
  var marks = [];
  var resizeFrame = 0;
  var pane = document.querySelector('.chat-wrap');

  // Additive light works over the dark pane; the grayscale field uses normal
  // coverage so its marks stay readable on a light surface.
  var PALETTES = {
    dark: {
      composite: 'lighter',
      backgroundStar: '#fff1c8',
      backgroundStarAlpha: 0.78,
      dust: ['255,250,225', '255,230,140', '255,200,90', '255,240,180', '255,175,70'],
      dustAlpha: 0.68,
      cloudAlpha: 0.82,
      starLineAlpha: 1,
      sphereGlow: '225,220,210',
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
      starLineAlpha: 0.8,
      sphereGlow: '120,120,120',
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

  // Area-uniform orbit sampling: the square root pushes radii outward, so the
  // field spreads across the pane instead of piling up around the core.
  function sampleOrbitRadius(min, max) {
    return min + (max - min) * Math.sqrt(Math.random());
  }

  function cross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x
    };
  }

  function normalize(vector) {
    var length = Math.sqrt(vector.x * vector.x + vector.y * vector.y + vector.z * vector.z) || 1;
    return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
  }

  function makeOrbit(radius) {
    var z = Math.random() * 2 - 1;
    var angle = Math.random() * TAU;
    var planar = Math.sqrt(1 - z * z);
    var direction = {
      x: planar * Math.cos(angle),
      y: planar * Math.sin(angle),
      z: z
    };
    var axis = normalize({
      x: randomBell(),
      y: randomBell(),
      z: randomBell()
    });
    var tangent = cross(direction, axis);
    var tangentLength = Math.sqrt(
      tangent.x * tangent.x + tangent.y * tangent.y + tangent.z * tangent.z
    );

    if (tangentLength < 0.1) {
      axis = Math.abs(direction.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
      tangent = cross(direction, axis);
    }

    tangent = normalize(tangent);
    var speed = Math.sqrt(ORBIT_MU / radius);

    return {
      position: {
        x: direction.x * radius,
        y: direction.y * radius,
        z: direction.z * radius
      },
      velocity: {
        x: tangent.x * speed,
        y: tangent.y * speed,
        z: tangent.z * speed
      }
    };
  }

  function projectParticles(mark, particles, spread) {
    var centerX = mark.width / 2;
    var centerY = mark.height / 2;
    var radiusX = mark.width * SCENE_SCALE_X * spread;
    var radiusY = mark.height * SCENE_SCALE_Y * spread;

    particles.forEach(function (particle) {
      var perspective = 1 / (1.45 - particle.position.z * 0.28);
      particle.x = centerX + particle.position.x * radiusX * perspective;
      particle.y = centerY + particle.position.y * radiusY * 0.82 * perspective;
      particle.depth = perspective;
    });
  }

  function projectAllParticles(mark) {
    projectParticles(mark, mark.stars, 1);
    projectParticles(mark, mark.dust, 1);
    projectParticles(mark, mark.motes, 1);
    projectParticles(mark, mark.clouds, 1);
    projectParticles(mark, mark.backgroundStars, 1.65);
  }

  function advanceParticles(mark, now) {
    var groups = [mark.stars, mark.dust, mark.motes, mark.clouds, mark.backgroundStars];
    var elapsed;
    var particle;
    var position;
    var velocity;
    var px;
    var py;
    var pz;
    var vx;
    var vy;
    var vz;
    var distanceSquared;
    var scale;
    var ax;
    var ay;
    var az;
    var nextX;
    var nextY;
    var nextZ;
    var nextDistanceSquared;
    var nextScale;
    var nextAx;
    var nextAy;
    var nextAz;
    var i;
    var j;
    var dt = ORBIT_STEP;
    var halfStepSquared = 0.5 * dt * dt;

    if (!mark.physicsLastTime) {
      mark.physicsLastTime = now;
      projectAllParticles(mark);
      return;
    }

    elapsed = clamp((now - mark.physicsLastTime) / 1000, 0, 0.05);
    mark.physicsLastTime = now;
    mark.physicsAccumulator += elapsed;

    while (mark.physicsAccumulator >= dt) {
      for (i = 0; i < groups.length; i++) {
        for (j = 0; j < groups[i].length; j++) {
          particle = groups[i][j];
          position = particle.position;
          velocity = particle.velocity;
          px = position.x;
          py = position.y;
          pz = position.z;
          vx = velocity.x;
          vy = velocity.y;
          vz = velocity.z;
          distanceSquared = px * px + py * py + pz * pz;
          scale = -ORBIT_MU / (distanceSquared * Math.sqrt(distanceSquared));
          ax = px * scale;
          ay = py * scale;
          az = pz * scale;
          nextX = px + vx * dt + ax * halfStepSquared;
          nextY = py + vy * dt + ay * halfStepSquared;
          nextZ = pz + vz * dt + az * halfStepSquared;
          nextDistanceSquared = nextX * nextX + nextY * nextY + nextZ * nextZ;
          nextScale = -ORBIT_MU / (nextDistanceSquared * Math.sqrt(nextDistanceSquared));
          nextAx = nextX * nextScale;
          nextAy = nextY * nextScale;
          nextAz = nextZ * nextScale;

          position.x = nextX;
          position.y = nextY;
          position.z = nextZ;
          velocity.x = vx + 0.5 * (ax + nextAx) * dt;
          velocity.y = vy + 0.5 * (ay + nextAy) * dt;
          velocity.z = vz + 0.5 * (az + nextAz) * dt;
        }
      }
      mark.physicsAccumulator -= dt;
    }

    projectAllParticles(mark);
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
    var size = mark.size;
    var density = clamp((mark.width * mark.height) / 900000, 0.6, 1.6);
    var count;
    var i;
    var shell;
    var orbit;

    mark.dust = [];
    for (i = 0; i < 3000 * density; i++) {
      orbit = makeOrbit(sampleOrbitRadius(0.3, 1.85));
      mark.dust.push({
        position: orbit.position,
        velocity: orbit.velocity,
        r: 0.4 + Math.random() * Math.random() * 1.8,
        c: (Math.random() * 5) | 0,
        ph: Math.random() * TAU,
        sp: 0.5 + Math.random() * 2
      });
    }

    mark.motes = [];
    count = 200 * density;
    for (i = 0; i < count; i++) {
      orbit = makeOrbit(sampleOrbitRadius(0.34, 1.85));
      mark.motes.push({
        position: orbit.position,
        velocity: orbit.velocity,
        s: size * (0.012 + Math.random() * 0.03),
        ph: Math.random() * TAU,
        sp: 0.2 + Math.random() * 0.6
      });
    }

    mark.clouds = [];
    count = 56 * density;
    for (i = 0; i < count; i++) {
      orbit = makeOrbit(sampleOrbitRadius(0.42, 1.88));
      mark.clouds.push({
        position: orbit.position,
        velocity: orbit.velocity,
        s: size * (0.16 + Math.random() * 0.3),
        c: (Math.random() * 4) | 0,
        ph: Math.random() * TAU,
        sp: 0.15 + Math.random() * 0.3,
        a: 0.05 + Math.random() * 0.07
      });
    }

    mark.stars = [];
    count = 16;
    for (i = 0; i < count; i++) {
      // Separate shells keep stars farther apart than their rendered radii.
      shell = 0.5 + 1.15 * i / (count - 1) + (Math.random() - 0.5) * 0.04;
      orbit = makeOrbit(shell);
      mark.stars.push({
        position: orbit.position,
        velocity: orbit.velocity,
        r: size * (0.0025 + Math.random() * 0.0015),
        ph: Math.random() * TAU,
        sp: 1 + Math.random() * 1.5
      });
    }
    mark.physicsLastTime = 0;
    mark.physicsAccumulator = 0;
    mark.backgroundStars = [];

    count = 300 * density;
    for (i = 0; i < count; i++) {
      orbit = makeOrbit(sampleOrbitRadius(1.1, 2.35));
      mark.backgroundStars.push({
        position: orbit.position,
        velocity: orbit.velocity,
        r: 0.3 + Math.random(),
        ph: Math.random() * TAU,
        sp: 0.6 + Math.random() * 2.5
      });
    }
    projectAllParticles(mark);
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

  function paintGravityWell(mark, palette) {
    var context = mark.ctx;
    var centerX = mark.width / 2;
    var centerY = mark.height / 2;
    var radiusX = mark.width * SCENE_SCALE_X;
    var radiusY = mark.height * SCENE_SCALE_Y;
    var glow;

    // Scale the radial gradient into an ellipse so the core matches the
    // aspect-stretched field instead of pooling in the middle of tall panes.
    context.save();
    context.translate(centerX, centerY);
    context.scale(radiusX / radiusY, 1);

    glow = context.createRadialGradient(
      -radiusY * 0.28,
      -radiusY * 0.34,
      radiusY * 0.04,
      0,
      0,
      radiusY
    );

    glow.addColorStop(0, 'rgba(' + palette.sphereGlow + ',0.16)');
    glow.addColorStop(0.65, 'rgba(' + palette.sphereGlow + ',0.06)');
    glow.addColorStop(1, 'rgba(' + palette.sphereGlow + ',0)');

    context.globalAlpha = 1;
    context.fillStyle = glow;
    context.beginPath();
    context.arc(0, 0, radiusY, 0, TAU);
    context.fill();
    context.restore();
  }

  function paint(mark, time) {
    var context = mark.ctx;
    var width = mark.width;
    var palette = PALETTES[mark.theme] || PALETTES.dark;
    var spriteSheet = getSprites(mark.theme);
    var i;
    var item;
    var alpha;
    var pulse;
    var drawSize;
    var boost;

    context.clearRect(0, 0, width, mark.height);
    context.globalCompositeOperation = palette.composite;
    paintGravityWell(mark, palette);

    for (i = 0; i < mark.backgroundStars.length; i++) {
      item = mark.backgroundStars[i];
      alpha = 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(time * item.sp + item.ph));
      context.globalAlpha = alpha * palette.backgroundStarAlpha;
      context.fillStyle = palette.backgroundStar;
      context.beginPath();
      context.arc(item.x, item.y, item.r * 1.3, 0, TAU);
      context.fill();
    }

    for (i = 0; i < mark.clouds.length; i++) {
      item = mark.clouds[i];
      pulse = 0.75 + 0.25 * Math.sin(time * item.sp + item.ph);
      drawSize = item.s * 1.25 * (1 + 0.06 * Math.sin(time * item.sp * 0.7 + item.ph));
      context.globalAlpha = item.a * palette.cloudAlpha * pulse;
      context.drawImage(
        spriteSheet[item.c],
        item.x - drawSize / 2,
        item.y - drawSize / 2,
        drawSize,
        drawSize
      );
    }

    for (i = 0; i < mark.motes.length; i++) {
      item = mark.motes[i];
      pulse = 0.5 + 0.5 * Math.sin(time * item.sp + item.ph);
      drawSize = item.s * 1.25 * (0.8 + 0.5 * pulse);
      context.globalAlpha = 0.12 + 0.38 * pulse;
      context.drawImage(
        spriteSheet[5],
        item.x - drawSize / 2,
        item.y - drawSize / 2,
        drawSize,
        drawSize
      );
    }

    for (i = 0; i < mark.dust.length; i++) {
      item = mark.dust[i];
      pulse = 0.55 + 0.45 * Math.sin(time * item.sp + item.ph);
      context.globalAlpha = pulse * palette.dustAlpha;
      context.fillStyle = 'rgb(' + palette.dust[item.c] + ')';
      context.beginPath();
      context.arc(item.x, item.y, item.r * 1.35, 0, TAU);
      context.fill();
    }

    for (i = 0; i < mark.stars.length; i++) {
      item = mark.stars[i];
      pulse = 0.7 + 0.3 * Math.sin(time * item.sp + item.ph);
      boost = 1 + 0.18 * Math.sin(time * 0.5 + item.ph);
      drawSize = item.r * 9.5 * pulse * boost * item.depth;
      context.globalAlpha = palette.starLineAlpha * 0.84;
      context.drawImage(
        spriteSheet[4],
        item.x - drawSize / 2,
        item.y - drawSize / 2,
        drawSize,
        drawSize
      );
      context.globalAlpha = pulse;
      flare(context, item.x, item.y, item.r * 2.5 * pulse * boost, 0.6, palette);
      context.globalAlpha = 1;
      context.fillStyle = palette.starCore;
      context.beginPath();
      context.arc(item.x, item.y, item.r * 0.6, 0, TAU);
      context.fill();
    }

    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
  }

  function paintStill(mark) {
    paint(mark, 0);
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

    advanceParticles(mark, now);
    paint(mark, now / 1000);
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
      frameId: 0,
      dust: [],
      motes: [],
      clouds: [],
      stars: [],
      backgroundStars: []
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
  // keeps the scene off the clock while a chat is open.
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
          ensureFrame(mark);
        } else {
          cancelFrame(mark);
        }
      });
    }).observe(pane, { attributes: true, attributeFilter: ['class'] });
  }
})();
