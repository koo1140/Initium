/*
 * Empty-state orbit mark.
 *
 * Spawn: every fresh mark gets new intro vectors, delays, durations and
 * randomized orbit periods/phases, so no two entrances are the same.
 *
 * Pointer: the scene leans toward the cursor and nearby spheres are pushed
 * away. CSS owns the easing back to rest.
 *
 * Click: a physical burst, not a keyframe. Each sphere is integrated as a
 * damped spring (a = -k*x - c*v): the impulse gives it inertia outward, the
 * spring decelerates it, pulls it back and lets it overshoot slightly before
 * settling. The CSS offset-path keeps the base orbit running underneath, so
 * the burst composes with the orbit instead of replacing it.
 */
(function () {
  'use strict';

  var motionQuery = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  var activeOrbit = null;
  var activeDots = null;
  var pointerX = 0;
  var pointerY = 0;
  var tiltX = 0;
  var tiltY = 0;
  var hoverFrame = 0;

  var particles = [];
  var burstFrame = 0;
  var lastBurstAt = 0;
  var seeded = typeof WeakSet === 'function' ? new WeakSet() : null;

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function resetOrbit(orbit) {
    if (!orbit) return;
    orbit.style.setProperty('--tilt-x', '0');
    orbit.style.setProperty('--tilt-y', '0');
    orbit.querySelectorAll('.chat-orbit-deflect').forEach(function (node) {
      node.style.setProperty('--push-x', '0px');
      node.style.setProperty('--push-y', '0px');
    });
  }

  // Every sphere sits inside a lane rotated by --angle. Translate values are
  // local to that lane, so screen-space vectors have to be rotated back
  // before they are written or the spheres move on the wrong bearing.
  function toLane(x, y, node) {
    var system = node.closest('.chat-orbit-system');
    var angle = system ? parseFloat(system.style.getPropertyValue('--angle')) : 0;
    if (!angle) return { x: x, y: y };

    var radians = angle * Math.PI / 180;
    var cos = Math.cos(radians);
    var sin = Math.sin(radians);
    return {
      x: x * cos + y * sin,
      y: y * cos - x * sin
    };
  }

  // How far a sphere can travel along (dx, dy) before it crosses the edge of
  // the chat area. The burst uses this as a ceiling so the explosion can be
  // violent without being cropped by .chat-main.
  function edgeDistance(bounds, x, y, dx, dy, margin) {
    var travel = Infinity;

    if (dx > 0.001) travel = Math.min(travel, (bounds.right - margin - x) / dx);
    else if (dx < -0.001) travel = Math.min(travel, (bounds.left + margin - x) / dx);

    if (dy > 0.001) travel = Math.min(travel, (bounds.bottom - margin - y) / dy);
    else if (dy < -0.001) travel = Math.min(travel, (bounds.top + margin - y) / dy);

    return Math.max(0, travel);
  }

  function findParticle(node) {
    for (var i = 0; i < particles.length; i++) {
      if (particles[i].node === node) return particles[i];
    }
    return null;
  }

  // The launch is a short half-sine thrust pulse against the outward spring,
  // not an instantaneous velocity kick. Simulate it once to find the peak
  // offset, so the burst can scale the whole volley inside the chat area.
  function thrustPeak(thrust, thrustTime, stiffness, damping) {
    var x = 0;
    var v = 0;
    var peak = 0;
    var step = 1 / 120;
    var time = 0;

    for (var i = 0; i < 240; i++) {
      time += step;
      var drive = time < thrustTime ? thrust * Math.sin(Math.PI * time / thrustTime) : 0;
      var accel = drive - stiffness * x - damping * v;
      v += accel * step;
      x += v * step;

      if (x > peak) peak = x;
      if (time > thrustTime && v < 0) break;
    }

    return peak;
  }

  function stepBurst(now) {
    burstFrame = 0;

    if (motionQuery && motionQuery.matches) {
      clearBursts();
      return;
    }

    if (!particles.length) {
      lastBurstAt = 0;
      return;
    }

    if (!lastBurstAt) lastBurstAt = now - 16;
    var dt = Math.min(0.05, Math.max(0.001, (now - lastBurstAt) / 1000));
    lastBurstAt = now;

    var alive = [];

    particles.forEach(function (particle) {
      if (!particle.node || !particle.node.isConnected) return;

      // Sub-step so low frame rates cannot make the spring explode.
      var steps = Math.ceil(dt / 0.008);
      var h = dt / steps;

      for (var i = 0; i < steps; i++) {
        if (particle.phase === 'out') {
          // Smooth thrust pulse, then just the outward spring: the sphere
          // accelerates from rest, coasts onto its peak and is eased down.
          var drive = 0;
          if (particle.age < particle.thrustTime) {
            drive = particle.thrust * Math.sin(Math.PI * particle.age / particle.thrustTime);
          }

          var ax = particle.dirX * drive
            - particle.stiffnessOut * particle.x
            - particle.dampingOut * particle.vx;
          var ay = particle.dirY * drive
            - particle.stiffnessOut * particle.y
            - particle.dampingOut * particle.vy;

          particle.vx += ax * h;
          particle.vy += ay * h;
          particle.x += particle.vx * h;
          particle.y += particle.vy * h;
          particle.age += h;
        } else {
          // Soft underdamped return. Starting from the turnaround at zero
          // velocity, it builds speed home, overshoots slightly and settles.
          var backX = -particle.stiffnessBack * particle.x - particle.dampingBack * particle.vx;
          var backY = -particle.stiffnessBack * particle.y - particle.dampingBack * particle.vy;
          particle.vx += backX * h;
          particle.vy += backY * h;
          particle.x += particle.vx * h;
          particle.y += particle.vy * h;
        }
      }

      var speed = Math.sqrt(particle.vx * particle.vx + particle.vy * particle.vy);

      if (particle.phase === 'out' && particle.age >= particle.thrustTime && particle.x * particle.vx + particle.y * particle.vy < 0) {
        particle.phase = 'back';
      }

      if (particle.phase === 'back' && Math.abs(particle.x) < 0.4 && Math.abs(particle.y) < 0.4 && speed < 3) {
        particle.node.style.translate = '';
      } else {
        particle.node.style.translate =
          particle.x.toFixed(2) + 'px ' + particle.y.toFixed(2) + 'px';
        alive.push(particle);
      }
    });

    particles = alive;

    if (alive.length) {
      burstFrame = requestAnimationFrame(stepBurst);
    } else {
      lastBurstAt = 0;
    }
  }

  function clearBursts() {
    if (burstFrame) cancelAnimationFrame(burstFrame);
    burstFrame = 0;
    particles.forEach(function (particle) {
      if (particle.node) particle.node.style.translate = '';
    });
    particles = [];
    lastBurstAt = 0;
  }

  function burst(orbit, event) {
    var orbitRect = orbit.getBoundingClientRect();
    var originX = event.clientX || orbitRect.left + orbitRect.width / 2;
    var originY = event.clientY || orbitRect.top + orbitRect.height / 2;
    var viewport = (orbit.closest('.chat-main') || document.documentElement).getBoundingClientRect();
    var plan = [];
    var fit = 1;

    orbit.querySelectorAll('.chat-orbit-dot').forEach(function (dot) {
      var node = dot.closest('.chat-orbit-depth');
      if (!node) return;

      var dotRect = dot.getBoundingClientRect();
      var centerX = dotRect.left + dotRect.width / 2;
      var centerY = dotRect.top + dotRect.height / 2;
      var dx = centerX - originX;
      var dy = centerY - originY;
      var distance = Math.sqrt(dx * dx + dy * dy);

      if (distance < 0.01) {
        var angle = Math.random() * Math.PI * 2;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        distance = 1;
      }

      var jitter = (Math.random() - 0.5) * 0.8;
      var cos = Math.cos(jitter);
      var sin = Math.sin(jitter);
      var dirX = (dx / distance) * cos - (dy / distance) * sin;
      var dirY = (dx / distance) * sin + (dy / distance) * cos;

      // Thrust, spring rates and return rates are all randomized a little
      // per sphere. The outward phase ramps force up and down; the return
      // phase is a soft, underdamped spring with a visible overshoot.
      var thrust = 4500 + Math.random() * 2200;
      var thrustTime = 0.3 + Math.random() * 0.09;
      var stiffnessOut = 15 + Math.random() * 10;
      var dampingOut = 2 * (0.18 + Math.random() * 0.1) * Math.sqrt(stiffnessOut);
      var stiffnessBack = 5 + Math.random() * 3;
      var dampingBack = 2 * (0.34 + Math.random() * 0.1) * Math.sqrt(stiffnessBack);
      var localDir = toLane(dirX, dirY, dot);
      var reach = thrustPeak(thrust, thrustTime, stiffnessOut, dampingOut);
      var room = edgeDistance(viewport, centerX, centerY, dirX, dirY, 88 + dotRect.width / 2);

      if (reach > room && reach > 0) fit = Math.min(fit, room / reach);

      plan.push({
        node: node,
        dirX: localDir.x,
        dirY: localDir.y,
        thrust: thrust,
        thrustTime: thrustTime,
        stiffnessOut: stiffnessOut,
        dampingOut: dampingOut,
        stiffnessBack: stiffnessBack,
        dampingBack: dampingBack
      });
    });

    fit = clamp(fit, 0, 1);
    if (fit < 0.02) return;

    if (burstFrame) cancelAnimationFrame(burstFrame);
    burstFrame = 0;
    lastBurstAt = 0;

    plan.forEach(function (item) {
      var existing = findParticle(item.node);
      if (existing) {
        // A second click mid-flight restarts the thrust pulse from wherever
        // the sphere currently is instead of teleporting it back first.
        existing.phase = 'out';
        existing.dirX = item.dirX;
        existing.dirY = item.dirY;
        existing.thrust = item.thrust * fit;
        existing.thrustTime = item.thrustTime;
        existing.age = 0;
        existing.stiffnessOut = item.stiffnessOut;
        existing.dampingOut = item.dampingOut;
        existing.stiffnessBack = item.stiffnessBack;
        existing.dampingBack = item.dampingBack;
      } else {
        particles.push({
          node: item.node,
          phase: 'out',
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          age: 0,
          dirX: item.dirX,
          dirY: item.dirY,
          thrust: item.thrust * fit,
          thrustTime: item.thrustTime,
          stiffnessOut: item.stiffnessOut,
          dampingOut: item.dampingOut,
          stiffnessBack: item.stiffnessBack,
          dampingBack: item.dampingBack
        });
      }
    });

    burstFrame = requestAnimationFrame(stepBurst);
  }

  function tick() {
    hoverFrame = 0;

    if (motionQuery && motionQuery.matches) {
      stop();
      return;
    }

    if (!activeOrbit || !activeOrbit.isConnected) {
      stop();
      return;
    }

    var rect = activeOrbit.getBoundingClientRect();
    var centerX = rect.left + rect.width / 2;
    var centerY = rect.top + rect.height / 2;

    var nx = clamp((pointerX - centerX) / (rect.width / 2), -1, 1);
    var ny = clamp((pointerY - centerY) / (rect.height / 2), -1, 1);
    tiltX += (nx - tiltX) * 0.16;
    tiltY += (ny - tiltY) * 0.16;
    activeOrbit.style.setProperty('--tilt-x', tiltX.toFixed(3));
    activeOrbit.style.setProperty('--tilt-y', tiltY.toFixed(3));

    var fieldRadius = rect.width * 0.45;
    var strength = rect.width * 0.1;

    activeDots.forEach(function (dot) {
      var target = dot.closest('.chat-orbit-deflect');
      if (!target) return;

      var dotRect = dot.getBoundingClientRect();
      var dx = dotRect.left + dotRect.width / 2 - pointerX;
      var dy = dotRect.top + dotRect.height / 2 - pointerY;
      var distance = Math.sqrt(dx * dx + dy * dy);

      if (distance < 0.01) {
        dx = 0;
        dy = -1;
        distance = 1;
      }

      var force = Math.max(0, 1 - distance / fieldRadius) * strength;
      var push = toLane((dx / distance) * force, (dy / distance) * force, dot);
      target.style.setProperty('--push-x', push.x.toFixed(1) + 'px');
      target.style.setProperty('--push-y', push.y.toFixed(1) + 'px');
    });

    hoverFrame = requestAnimationFrame(tick);
  }

  function start(orbit) {
    if (activeOrbit !== orbit) {
      resetOrbit(activeOrbit);
      activeOrbit = orbit;
      activeDots = Array.prototype.slice.call(
        orbit.querySelectorAll('.chat-orbit-dot')
      );
      tiltX = 0;
      tiltY = 0;
    }

    if (!hoverFrame) hoverFrame = requestAnimationFrame(tick);
  }

  function stop() {
    if (hoverFrame) {
      cancelAnimationFrame(hoverFrame);
      hoverFrame = 0;
    }
    resetOrbit(activeOrbit);
    activeOrbit = null;
    activeDots = null;
  }

  // Fresh mark: randomize the spawn of every sphere and give each lane its
  // own period/phase so the cluster never repeats the same formation.
  function seed(orbit) {
    if (!orbit) return;
    if (seeded) {
      if (seeded.has(orbit)) return;
      seeded.add(orbit);
    }

    orbit.querySelectorAll('.chat-orbit-mover').forEach(function (mover) {
      var duration = parseFloat(mover.style.getPropertyValue('--dur')) || 30;
      var period = duration * (0.9 + Math.random() * 0.2);
      mover.style.setProperty('--dur', period.toFixed(2) + 's');
      mover.style.setProperty('--phase', (-Math.random() * period).toFixed(2) + 's');
    });

    var dots = Array.prototype.slice.call(orbit.querySelectorAll('.chat-orbit-dot'));
    dots.forEach(function (dot) {
      dot.style.animation = 'none';

      var angle = Math.random() * Math.PI * 2;
      var reach = 130 + Math.random() * 130;
      dot.style.setProperty('--from-x', Math.round(Math.cos(angle) * reach) + 'px');
      dot.style.setProperty('--from-y', Math.round(Math.sin(angle) * reach) + 'px');
      dot.style.setProperty('--in-delay', (0.08 + Math.random() * 0.9).toFixed(2) + 's');
      dot.style.setProperty('--in-duration', (1.9 + Math.random() * 0.9).toFixed(2) + 's');
    });

    // A cloned mark may already have started the previous spawn before this
    // runs; flush once, then let every dot restart with the new vectors.
    orbit.getBoundingClientRect();
    dots.forEach(function (dot) {
      dot.style.animation = '';
    });
  }

  document.addEventListener('pointermove', function (event) {
    if (motionQuery && motionQuery.matches) return;

    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    var orbit = target.closest('.chat-orbit');
    if (!orbit) {
      if (activeOrbit && !activeOrbit.contains(target)) stop();
      return;
    }

    pointerX = event.clientX;
    pointerY = event.clientY;
    start(orbit);
  }, { passive: true });

  document.addEventListener('pointerdown', function (event) {
    if (event.button !== 0) return;
    if (motionQuery && motionQuery.matches) return;

    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;

    var orbit = target.closest('.chat-orbit');
    if (!orbit) return;
    burst(orbit, event);
  }, { passive: true });

  document.addEventListener('pointerout', function (event) {
    if (!activeOrbit) return;

    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('.chat-orbit') !== activeOrbit) return;

    var related = event.relatedTarget;
    if (related && activeOrbit.contains(related)) return;
    stop();
  }, { passive: true });

  // The empty state is rebuilt from innerHTML on every new chat, so watch for
  // fresh marks instead of binding listeners to a single element.
  var observer = new MutationObserver(function (records) {
    records.forEach(function (record) {
      record.addedNodes.forEach(function (node) {
        if (!node || node.nodeType !== 1) return;
        if (node.matches && node.matches('.chat-orbit')) seed(node);
        if (node.querySelectorAll) {
          node.querySelectorAll('.chat-orbit').forEach(seed);
        }
      });
    });
  });

  observer.observe(document.body, { childList: true, subtree: true });
  document.querySelectorAll('.chat-orbit').forEach(seed);
})();
