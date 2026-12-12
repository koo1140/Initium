(function () {
  'use strict';

  var AGENT_COLORS = ['#FF5A1F', '#2B54D6', '#5F7D00', '#B3216B', '#0E7C7B', '#8A5A00', '#6D4AC8', '#14666B'];
  var SHAPE_LABELS = {
    circle: 'Circle', square: 'Square', triangle: 'Triangle', diamond: 'Diamond',
    hexagon: 'Hexagon', pentagon: 'Pentagon', ring: 'Ring', cross: 'Cross',
  };
  var CAPABILITY_LABELS = {
    particle_read: ['Read inputs', 'See habitat particles and mark them read.'],
    particle_write: ['Write inputs', 'Add its own particles to the habitat.'],
    output_write: ['Publish outputs', 'Write finished pieces to the Outputs panel.'],
    agent_communicate: ['Message agents', 'Send private notes to another agent.'],
    agent_create: ['Create agents', 'Create new agents inside the owner’s limits.'],
    memory_write: ['Keep private memory', 'Maintain notes that persist between wakes.'],
  };
  var EVENT_LABELS = {
    particle_created: 'Input added',
    particle_read: 'Input read',
    agent_message: 'Agent message',
    output_created: 'Output published',
    wake_scheduled: 'Wake scheduled',
    wake_started: 'Wake started',
    wake_completed: 'Wake completed',
    wake_failed: 'Wake failed',
    wake_deferred: 'Wake deferred',
    wake_reclaimed: 'Wake reclaimed',
    wake_retry_scheduled: 'Retry scheduled',
    model_call: 'Model call',
    tool_failed: 'Tool failure',
    agent_failed: 'Agent failed',
    agent_created: 'Agent created',
    agent_updated: 'Agent updated',
    agent_started: 'Agent started',
    agent_stopped: 'Agent stopped',
    agent_archived: 'Agent archived',
    agent_moved: 'Agent moved',
    agent_memory_updated: 'Memory updated',
    habitat_created: 'Habitat founded',
    habitat_updated: 'Habitat updated',
    invitation_created: 'Invitation sent',
    invitation_accepted: 'Invitation accepted',
    invitation_declined: 'Invitation declined',
    invitation_revoked: 'Invitation revoked',
    member_removed: 'Member removed',
    member_left: 'Member left',
  };
  var EVENT_TONES = {
    wake_failed: 'danger', tool_failed: 'danger', agent_failed: 'danger',
    wake_completed: 'success', output_created: 'success',
    agent_created: 'success', agent_started: 'success', agent_stopped: 'success',
    invitation_accepted: 'success', habitat_created: 'success',
    wake_scheduled: 'active', wake_started: 'active', wake_deferred: 'active',
    wake_reclaimed: 'active', wake_retry_scheduled: 'active', model_call: 'active',
  };
  var WAKE_STATE_LABELS = {
    pending: 'Scheduled',
    leased: 'Starting',
    running: 'Running',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
  };

  var state = null;
  var isOwner = false;
  var eventCursor = 0;
  var olderParticles = [];
  var olderOutputs = [];
  var olderEvents = [];
  var hasMoreOlderParticles = false;
  var hasMoreOlderOutputs = false;
  var hasMoreOlderEvents = false;
  var selected = null;
  var formsReady = false;
  var loadSeq = 0;
  var refreshFailed = false;
  var streamAbort = null;
  var streamTimer = null;
  var reloadTimer = null;
  var streamGeneration = 0;
  var streamPollTimer = null;
  var streamLive = false;
  var reconnectDelay = 2000;
  var redirected401 = false;
  var motionOn = true;
  var agentOptionsSignature = '';
  var welcomeDismissed = false;
  var draggingAgent = false;
  var pendingFocusKey = null;
  try { welcomeDismissed = localStorage.getItem('initium-habitat-welcome-off') === '1'; } catch { /* private mode */ }

  function byId(id) { return document.getElementById(id); }
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function toast(message, kind) {
    var wrap = byId('hb-toasts');
    if (!wrap || !message) return;
    var node = el('div', 'hb-toast', message);
    node.dataset.kind = kind || 'info';
    wrap.appendChild(node);
    while (wrap.children.length > 4) wrap.removeChild(wrap.firstChild);
    var timer = setTimeout(function () {
      if (node.parentNode) node.parentNode.removeChild(node);
    }, kind === 'error' ? 7000 : 4200);
    node.addEventListener('click', function () {
      clearTimeout(timer);
      if (node.parentNode) node.parentNode.removeChild(node);
    });
  }
  function announce(message, kind) {
    var node = byId('hb-announce');
    node.textContent = '';
    toast(message, kind);
    if (!message) return;
    requestAnimationFrame(function () { node.textContent = message; });
  }
  function setConnection(label, mode) {
    var node = byId('hb-connection');
    node.textContent = label;
    if (mode) node.dataset.state = mode;
    else delete node.dataset.state;
  }
  function formatWhen(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (Number.isNaN(date.getTime())) return String(iso);
    return date.toLocaleString();
  }
  function formatAge(iso) {
    if (!iso) return '';
    var ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    var minutes = Math.floor(ms / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + 'm ago';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + 'h ago';
    var days = Math.floor(hours / 24);
    return days + 'd ago';
  }
  function formatFuture(iso) {
    if (!iso) return '';
    var ms = new Date(iso).getTime() - Date.now();
    if (!Number.isFinite(ms)) return '';
    if (ms <= 0) return 'due now';
    var minutes = Math.ceil(ms / 60000);
    if (minutes < 1) return 'in under a minute';
    if (minutes < 60) return 'in ' + minutes + 'm';
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return 'in ' + hours + 'h';
    var days = Math.floor(hours / 24);
    return 'in ' + days + 'd';
  }
  function wakeSpan(iso) {
    var node = el('span', null, formatFuture(iso));
    if (iso) {
      node.dataset.wakeTs = iso;
      node.title = formatWhen(iso);
    }
    return node;
  }
  function eventLabel(kind) {
    if (EVENT_LABELS[kind]) return EVENT_LABELS[kind];
    return String(kind || 'Activity').replace(/_/g, ' ').replace(/^./, function (letter) {
      return letter.toUpperCase();
    });
  }
  function eventTone(kind) {
    return EVENT_TONES[kind] || '';
  }
  function capabilityLabel(capability) {
    var entry = CAPABILITY_LABELS[capability];
    return entry ? entry[0] : capability;
  }
  function capabilityDescription(capability) {
    var entry = CAPABILITY_LABELS[capability];
    return entry ? entry[1] : '';
  }
  function nextAgentColor() {
    var count = state && state.agents ? state.agents.length : 0;
    return AGENT_COLORS[count % AGENT_COLORS.length];
  }
  function hexColor(value, fallback) {
    var text = String(value || '').trim();
    var short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(text);
    if (short) return ('#' + short[1] + short[1] + short[2] + short[2] + short[3] + short[3]).toUpperCase();
    if (/^#[0-9a-f]{6}$/i.test(text)) return text.toUpperCase();
    return fallback;
  }
  var styleSync = {};
  function syncShapePreview(prefix) {
    var shapeSelect = byId(prefix + '-shape');
    var colorInput = byId(prefix + '-color');
    var preview = byId(prefix + '-preview');
    if (!shapeSelect || !colorInput || !preview) return;
    var shape = shapeSelect.value || 'circle';
    var color = colorInput.value || '#FF5A1F';
    var swatch = preview.firstElementChild;
    if (!swatch) {
      swatch = el('span');
      preview.appendChild(swatch);
    }
    swatch.className = 'hb-agent-shape hb-shape-' + shape;
    if (shape === 'ring') {
      swatch.style.background = '';
      swatch.style.borderColor = color;
    } else {
      swatch.style.borderColor = '';
      swatch.style.background = color;
    }
  }
  function bindStylePreview(prefix) {
    var shapeSelect = byId(prefix + '-shape');
    var colorInput = byId(prefix + '-color');
    if (!shapeSelect || !colorInput) return;
    function sync() { syncShapePreview(prefix); }
    shapeSelect.addEventListener('change', sync);
    colorInput.addEventListener('input', sync);
    styleSync[prefix] = sync;
    sync();
  }
  function prettyDetails(details) {
    if (!details || !Object.keys(details).length) return '—';
    try { return JSON.stringify(details, null, 2); } catch { return String(details); }
  }
  function ageSpan(iso) {
    var node = el('span', null, formatAge(iso));
    if (iso) node.dataset.ageTs = iso;
    return node;
  }
  function ageClass(iso) {
    if (!iso) return 'hb-age-old';
    var minutes = (Date.now() - new Date(iso).getTime()) / 60000;
    if (minutes < 5) return 'hb-age-fresh';
    if (minutes < 60) return 'hb-age-recent';
    if (minutes < 1440) return 'hb-age-day';
    return 'hb-age-old';
  }
  function hashString(text) {
    var hash = 2166136261;
    var value = String(text || '');
    for (var i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return Math.abs(hash);
  }
  function particlePosition(particle) {
    var hash = hashString(particle.id || String(particle.seq));
    var angle = ((hash % 6283) / 1000);
    var radius = 9 + (hash % 340) / 10;
    var x = 50 + Math.cos(angle) * radius;
    var y = 50 + Math.sin(angle) * radius;
    return {
      x: Math.min(95, Math.max(5, x)),
      y: Math.min(95, Math.max(5, y)),
    };
  }

  // Deterministic, collision-aware layout for the dots. The box is also an
  // input surface, so touching targets must not pile on top of each other.
  function layoutParticles(particles, agents) {
    var box = byId('hb-gray-box');
    var width = box && box.clientWidth ? box.clientWidth : 600;
    var spacing = Math.max(4.5, (30 / Math.max(width, 220)) * 100);
    var placed = [];
    (agents || []).forEach(function (agent) {
      var pos = clampToCircle(agent.position, 43);
      placed.push({ x: pos.x, y: pos.y, required: spacing * 1.35 });
    });
    var positions = new Map();
    particles.forEach(function (particle) {
      var seed = Number(particle.seq) || hashString(particle.id);
      var baseAngle = (seed % 360) * 2.399963229728653;
      var best = null;
      var bestScore = -1;
      for (var attempt = 0; attempt < 40; attempt++) {
        var angle = baseAngle + attempt * 1.7;
        var radius = 12 + ((seed * 7 + attempt * 6) % 31);
        var x = 50 + Math.cos(angle) * radius;
        var y = 50 + Math.sin(angle) * radius;
        if (Math.sqrt((x - 50) * (x - 50) + (y - 50) * (y - 50)) > 43) continue;
        var nearest = Infinity;
        var clear = true;
        for (var i = 0; i < placed.length; i++) {
          var dx = x - placed[i].x;
          var dy = y - placed[i].y;
          var distance = Math.sqrt(dx * dx + dy * dy);
          if (distance < placed[i].required) clear = false;
          if (distance < nearest) nearest = distance;
        }
        if (nearest > bestScore) {
          bestScore = nearest;
          best = { x: x, y: y };
        }
        if (clear) break;
      }
      if (!best) best = particlePosition(particle);
      positions.set(particle.id, best);
      placed.push({ x: best.x, y: best.y, required: spacing });
    });
    return positions;
  }
  function clampToCircle(pos, maxRadius) {
    var rMax = maxRadius || 43;
    var x = Number(pos && pos.x);
    var y = Number(pos && pos.y);
    if (!Number.isFinite(x)) x = 50;
    if (!Number.isFinite(y)) y = 50;
    var dx = x - 50;
    var dy = y - 50;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > rMax && dist > 0) {
      var scale = rMax / dist;
      return { x: 50 + dx * scale, y: 50 + dy * scale };
    }
    return { x: x, y: y };
  }
  function agentColor(agent, index) {
    return hexColor(agent && agent.color, AGENT_COLORS[(index || 0) % AGENT_COLORS.length]);
  }
  function agentIndex(agentId) {
    if (!state) return 0;
    var index = state.agents.findIndex(function (agent) { return agent.id === agentId; });
    return index === -1 ? 0 : index;
  }
  function modelLabel(agent) {
    if (!agent) return '';
    var model = agent.model || {};
    return model.model || agent.modelChoice || '';
  }
  function capabilityList(agent) {
    return (agent.capabilities || []).join(', ') || 'none';
  }

  async function api(path, options) {
    var response = await fetch(path, Object.assign(
      { credentials: 'same-origin' },
      options || {},
    ));
    var data = null;
    try { data = await response.json(); } catch { data = null; }
    if (response.status === 401 && !redirected401) {
      redirected401 = true;
      window.location.href = '/login.html';
    }
    if (!response.ok) {
      var error = new Error((data && data.error) || ('Request failed (' + response.status + ').'));
      error.status = response.status;
      error.code = data && data.code;
      throw error;
    }
    return data || {};
  }

  function jsonOptions(body) {
    return {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    };
  }

  function combinedParticles() {
    if (!state) return [];
    var merged = new Map();
    olderParticles.concat(state.particles || []).forEach(function (particle) {
      merged.set(particle.id, particle);
    });
    return Array.from(merged.values()).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  }

  function combinedOutputs() {
    if (!state) return [];
    var merged = new Map();
    olderOutputs.concat(state.outputs || []).forEach(function (output) {
      merged.set(output.id, output);
    });
    return Array.from(merged.values()).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  }

  function combinedEvents() {
    if (!state) return [];
    var merged = new Map();
    olderEvents.concat(state.events || []).forEach(function (event) {
      merged.set(event.seq || event.id, event);
    });
    return Array.from(merged.values()).sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
  }

  // ---- details ---------------------------------------------------------------

  function revealDetails() {
    var panel = byId('hb-detail-panel');
    if (!panel) return;
    if (window.innerWidth <= 980) {
      var boxTab = byId('hb-tab-box');
      if (boxTab && boxTab.getAttribute('aria-selected') !== 'true') boxTab.click();
    }
    setTimeout(function () {
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      try { panel.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' }); } catch { panel.scrollIntoView(); }
    }, 40);
  }

  function renderDetails(title, rows, flash) {
    var body = byId('hb-detail-body');
    body.replaceChildren();
    var heading = el('h4', 'hb-subheading', title);
    body.appendChild(heading);
    var list = el('dl');
    rows.forEach(function (row) {
      list.appendChild(el('dt', null, row[0]));
      var value = row[1];
      list.appendChild(el('dd', null, value == null || value === '' ? '—' : String(value)));
    });
    body.appendChild(list);
    byId('hb-detail-close').hidden = false;
    var panel = byId('hb-detail-panel');
    if (panel) {
      panel.classList.remove('is-updated');
      if (flash) {
        void panel.offsetWidth;
        panel.classList.add('is-updated');
      }
    }
    if (flash) {
      var status = byId('hb-detail-status');
      if (status) {
        status.textContent = '';
        requestAnimationFrame(function () { status.textContent = title + ' details shown.'; });
      }
      revealDetails();
    }
  }

  function clearDetails() {
    byId('hb-detail-body').replaceChildren();
    byId('hb-detail-body').appendChild(el('p', 'hb-empty', 'Select a particle dot, an agent, an output or an event to see its details here.'));
    byId('hb-detail-close').hidden = true;
    var panel = byId('hb-detail-panel');
    if (panel) panel.classList.remove('is-updated');
    selected = null;
  }

  function particleDetails(particle, skipBoxSync) {
    selected = { type: 'particle', id: particle.id };
    var reads = (particle.readByAgentIds || []).length
      ? particle.readByAgentIds.map(function (id) {
        var agent = (state.agents || []).find(function (entry) { return entry.id === id; });
        return agent ? agent.name : id;
      }).join(', ')
      : 'No agent yet';
    var visibilityLabel = 'Whole habitat';
    if (particle.visibility === 'agent') {
      var target = (state.agents || []).find(function (entry) { return entry.id === particle.targetAgentId; });
      visibilityLabel = target ? 'Private to ' + target.name : 'Private to one agent';
    }
    renderDetails('Particle', [
      ['Author', particle.authorLabel || particle.authorType],
      ['When', formatWhen(particle.createdAt) + ' (' + formatAge(particle.createdAt) + ')'],
      ['Visibility', visibilityLabel],
      ['Read by', reads],
      ['Content', particle.content],
    ], !skipBoxSync);
    if (!skipBoxSync) renderBox();
  }

  function agentDetails(agent, skipBoxSync) {
    selected = { type: 'agent', id: agent.id };
    renderDetails('Agent — ' + agent.name, [
      ['Status', agent.status],
      ['Next wake', agent.nextWakeAt ? formatWhen(agent.nextWakeAt) + ' (' + formatFuture(agent.nextWakeAt) + ')' : '—'],
      ['Model', modelLabel(agent) + ' (' + ((agent.model && agent.model.transport) || '') + ')'],
      ['Shape', SHAPE_LABELS[agent.shape] || agent.shape],
      ['Colour', agent.color || 'default'],
      ['Position', 'x=' + agent.position.x + '%, y=' + agent.position.y + '%'],
      ['Capabilities', capabilityList(agent)],
      ['Current activity', agent.currentActivity || '—'],
      ['Unread particles', String(agent.unreadCount || 0)],
      ['Identity', agent.identity || '—'],
      ['Memory', agent.memory || '—'],
      ['Last error', agent.lastError || '—'],
    ], !skipBoxSync);
    if (!skipBoxSync) renderBox();
  }

  function outputDetails(output, skipBoxSync) {
    selected = { type: 'output', id: output.id };
    renderDetails('Output', [
      ['Title', output.title],
      ['Author', output.authorLabel || '—'],
      ['When', formatWhen(output.createdAt)],
      ['Content', output.content],
    ], !skipBoxSync);
    if (!skipBoxSync) renderBox();
  }

  function eventDetails(event, skipBoxSync) {
    selected = { type: 'event', id: event.seq || event.id };
    renderDetails('Activity — ' + eventLabel(event.kind), [
      ['Kind', eventLabel(event.kind) + ' (' + event.kind + ')'],
      ['When', formatWhen(event.createdAt)],
      ['Actor', event.actorLabel || event.actorType],
      ['Message', event.message || '—'],
      ['Details', prettyDetails(event.details)],
    ], !skipBoxSync);
    if (!skipBoxSync) renderBox();
  }

  function refreshSelectedDetails() {
    if (!selected || !state) return;
    if (selected.type === 'agent') {
      var agent = (state.agents || []).find(function (entry) { return entry.id === selected.id; });
      if (agent) agentDetails(agent, true);
      else clearDetails();
    } else if (selected.type === 'particle') {
      var particle = combinedParticles().find(function (entry) { return entry.id === selected.id; });
      if (particle) particleDetails(particle, true);
      else clearDetails();
    } else if (selected.type === 'output') {
      var output = combinedOutputs().find(function (entry) { return entry.id === selected.id; });
      if (output) outputDetails(output, true);
      else clearDetails();
    } else if (selected.type === 'event') {
      var ev = combinedEvents().find(function (entry) { return (entry.seq || entry.id) === selected.id; });
      if (ev) eventDetails(ev, true);
      else clearDetails();
    }
  }

  // ---- rendering -------------------------------------------------------------

  function renderParticles() {
    var list = byId('hb-particle-list');
    list.replaceChildren();
    var particles = combinedParticles();
    var query = byId('hb-filter-query').value.trim().toLowerCase();
    var author = byId('hb-filter-author').value;
    var readState = byId('hb-filter-read').value;
    var visible = particles.filter(function (particle) {
      if (query && particle.content.toLowerCase().indexOf(query) === -1) return false;
      if (author && particle.authorType !== author) return false;
      if (readState === 'unread' && (particle.readByAgentIds || []).length) return false;
      if (readState === 'read' && !(particle.readByAgentIds || []).length) return false;
      return true;
    });
    visible.slice().reverse().forEach(function (particle) {
      var item = el('li');
      var card = el('button', 'hb-card');
      card.type = 'button';
      card.dataset.focusKey = 'particle-' + particle.id;
      var meta = el('div', 'hb-card-meta');
      meta.appendChild(el('span', null, particle.authorLabel || particle.authorType));
      meta.appendChild(ageSpan(particle.createdAt));
      card.appendChild(meta);
      card.appendChild(el('p', 'hb-card-content', particle.content));
      var unread = !(particle.readByAgentIds || []).length;
      card.appendChild(el('span', 'hb-badge' + (unread ? ' hb-badge-unread' : ''), unread ? 'Unread by agents' : 'Read by an agent'));
      if (particle.visibility === 'agent') {
        var target = (state.agents || []).find(function (entry) { return entry.id === particle.targetAgentId; });
        card.appendChild(el('span', 'hb-badge', target ? 'Private to ' + target.name : 'Private'));
      }
      card.addEventListener('click', function () { particleDetails(particle); });
      item.appendChild(card);
      list.appendChild(item);
    });
    byId('hb-particles-empty').hidden = particles.length !== 0;
    byId('hb-particles-filtered-empty').hidden = !(particles.length && !visible.length);
    byId('hb-particles-older').hidden = !hasMoreOlderParticles || !particles.length;
    var pending = state.pendingParticleCount || 0;
    byId('hb-pending-count').textContent = pending
      ? pending + ' pending'
      : 'No pending inputs';
  }

  function renderOutputs() {
    var list = byId('hb-output-list');
    list.replaceChildren();
    var agentFilterNode = byId('hb-filter-output-agent');
    var agentFilter = agentFilterNode ? agentFilterNode.value : '';
    var allOutputs = combinedOutputs();
    var outputs = allOutputs.filter(function (output) {
      return !agentFilter || output.agentId === agentFilter;
    });
    outputs.slice().reverse().forEach(function (output) {
      var item = el('li');
      var card = el('button', 'hb-card');
      card.type = 'button';
      card.dataset.focusKey = 'output-' + output.id;
      var meta = el('div', 'hb-card-meta');
      meta.appendChild(el('span', null, output.authorLabel || 'Output'));
      meta.appendChild(ageSpan(output.createdAt));
      card.appendChild(meta);
      card.appendChild(el('p', 'hb-card-title', output.title || 'Output'));
      card.appendChild(el('p', 'hb-card-content', output.content));
      card.addEventListener('click', function () { outputDetails(output); });
      item.appendChild(card);
      list.appendChild(item);
    });
    byId('hb-outputs-empty').hidden = outputs.length !== 0;
    byId('hb-outputs-empty').textContent = allOutputs.length && !outputs.length
      ? 'No outputs from this agent yet.'
      : 'No outputs yet. When an agent finishes work, it will appear here.';
    var olderBtn = byId('hb-outputs-older');
    if (olderBtn) olderBtn.hidden = !hasMoreOlderOutputs || !allOutputs.length;
  }

  function eventMatches(event) {
    var kindFilter = byId('hb-filter-event-kind').value;
    var agentFilter = byId('hb-filter-event-agent').value;
    if (kindFilter === 'particle' && event.kind.indexOf('particle') !== 0 && event.kind !== 'agent_message') return false;
    if (kindFilter === 'output' && event.kind !== 'output_created') return false;
    if (kindFilter === 'wake' && event.kind.indexOf('wake') !== 0 && event.kind !== 'agent_failed') return false;
    if (kindFilter === 'model_call' && event.kind !== 'model_call') return false;
    if (kindFilter === 'agent' && event.kind.indexOf('agent') !== 0) return false;
    if (kindFilter === 'invitation' && event.kind.indexOf('invitation') !== 0 && event.kind.indexOf('member') !== 0) return false;
    if (kindFilter === 'tool' && event.kind !== 'tool_failed') return false;
    if (agentFilter && event.agentId !== agentFilter && event.actorAgentId !== agentFilter) return false;
    return true;
  }

  function renderEvents() {
    var list = byId('hb-event-list');
    list.replaceChildren();
    var events = combinedEvents().filter(eventMatches);
    events.slice().reverse().forEach(function (event) {
      var item = el('li');
      var card = el('button', 'hb-card');
      card.type = 'button';
      card.dataset.focusKey = 'event-' + event.seq;
      var meta = el('div', 'hb-card-meta');
      var kind = el('span', 'hb-event-kind', eventLabel(event.kind));
      var tone = eventTone(event.kind);
      if (tone) kind.dataset.tone = tone;
      kind.title = event.kind;
      meta.appendChild(kind);
      meta.appendChild(ageSpan(event.createdAt));
      card.appendChild(meta);
      card.appendChild(el('p', 'hb-card-content', event.message || event.kind));
      card.addEventListener('click', function () { eventDetails(event); });
      item.appendChild(card);
      list.appendChild(item);
    });
    byId('hb-events-empty').hidden = events.length !== 0;
    byId('hb-events-older').hidden = !hasMoreOlderEvents || !combinedEvents().length;
  }

  function hideBoxTip() {
    var tip = byId('hb-tip');
    if (!tip) return;
    tip.hidden = true;
    tip.replaceChildren();
  }

  function showBoxTip(target, titleText, bodyText) {
    var tip = byId('hb-tip');
    if (!tip || !target) return;
    tip.replaceChildren();
    tip.appendChild(el('strong', null, titleText));
    if (bodyText) tip.appendChild(el('span', null, bodyText));
    tip.hidden = false;
    var rect = target.getBoundingClientRect();
    var tipRect = tip.getBoundingClientRect();
    var centerX = rect.left + rect.width / 2;
    var left = Math.min(Math.max(centerX, tipRect.width / 2 + 8), window.innerWidth - tipRect.width / 2 - 8);
    var top = rect.top - tipRect.height - 9;
    if (top < 8) top = rect.bottom + 10;
    tip.style.left = left + 'px';
    tip.style.top = Math.max(8, top) + 'px';
  }

  function bindBoxTip(target, titleText, bodyText) {
    target.addEventListener('pointerenter', function (event) {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      showBoxTip(target, titleText, bodyText);
    });
    target.addEventListener('pointerleave', hideBoxTip);
    target.addEventListener('focus', function () { showBoxTip(target, titleText, bodyText); });
    target.addEventListener('blur', hideBoxTip);
  }

  function bindAgentDrag(marker, agent) {
    if (!isOwner) return;
    marker.classList.add('is-draggable');
    var drag = null;
    var nudgeTimer = null;

    function savePosition(position, speak) {
      api('/api/habitat/agents/' + encodeURIComponent(agent.id), Object.assign({ method: 'PATCH' }, jsonOptions({ position: position })))
        .then(function () {
          renderAll();
          if (speak) announce(agent.name + ' moved.', 'success');
        })
        .catch(function (error) {
          announce('Could not move ' + agent.name + '. ' + error.message, 'error');
          return loadState(false);
        });
    }

    function positionFromEvent(event, rect) {
      return clampToCircle({
        x: ((event.clientX - rect.left) / rect.width) * 100,
        y: ((event.clientY - rect.top) / rect.height) * 100,
      }, 43);
    }

    marker.addEventListener('pointerdown', function (event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      var box = byId('hb-gray-box');
      if (!box) return;
      if (nudgeTimer) {
        clearTimeout(nudgeTimer);
        nudgeTimer = null;
      }
      var nextDrag = {
        pointerId: event.pointerId,
        rect: box.getBoundingClientRect(),
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        position: null,
      };
      drag = nextDrag;
      nextDrag.guard = setTimeout(function () {
        if (drag !== nextDrag) return;
        drag = null;
        draggingAgent = false;
        marker.classList.remove('is-dragging');
        renderBox();
      }, 15000);
      marker.classList.add('is-dragging');
      draggingAgent = true;
      hideBoxTip();
      try { marker.setPointerCapture(event.pointerId); } catch { /* not captured */ }
    });

    marker.addEventListener('pointermove', function (event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      var dx = event.clientX - drag.startX;
      var dy = event.clientY - drag.startY;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
      drag.moved = true;
      event.preventDefault();
      var position = positionFromEvent(event, drag.rect);
      drag.position = position;
      marker.style.left = position.x + '%';
      marker.style.top = position.y + '%';
    });

    function finishDrag(event) {
      if (!drag || (event.pointerId != null && event.pointerId !== drag.pointerId)) return;
      var current = drag;
      drag = null;
      if (current.guard) clearTimeout(current.guard);
      draggingAgent = false;
      marker.classList.remove('is-dragging');
      try { marker.releasePointerCapture(current.pointerId); } catch { /* already released */ }
      if (!current.moved) return;
      marker.dataset.dragged = 'true';
      var position = current.position || agent.position;
      agent.position = { x: Math.round(position.x), y: Math.round(position.y) };
      if (selected && selected.type === 'agent' && selected.id === agent.id) agentDetails(agent, true);
      pendingFocusKey = marker.dataset.focusKey || null;
      savePosition(agent.position, true);
    }

    marker.addEventListener('pointerup', finishDrag);
    marker.addEventListener('pointercancel', finishDrag);
    marker.addEventListener('lostpointercapture', function (event) { if (drag) finishDrag(event); });

    marker.addEventListener('keydown', function (event) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      var step = event.shiftKey ? 5 : 1;
      var next = {
        x: agent.position.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
        y: agent.position.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0),
      };
      next = clampToCircle(next, 43);
      agent.position = { x: Math.round(next.x), y: Math.round(next.y) };
      marker.style.left = next.x + '%';
      marker.style.top = next.y + '%';
      if (selected && selected.type === 'agent' && selected.id === agent.id) agentDetails(agent, true);
      pendingFocusKey = marker.dataset.focusKey || null;
      if (nudgeTimer) clearTimeout(nudgeTimer);
      nudgeTimer = setTimeout(function () {
        nudgeTimer = null;
        savePosition(agent.position);
      }, 450);
    });
  }

  function renderBox() {
    if (draggingAgent) return;
    var dots = byId('hb-dots');
    var layer = byId('hb-agents-layer');
    var lines = byId('hb-lines');
    hideBoxTip();
    dots.replaceChildren();
    layer.replaceChildren();
    lines.replaceChildren();
    var particles = combinedParticles();
    var agents = state.agents || [];
    var particlePositions = layoutParticles(particles, agents);
    var byIdMap = new Map();
    particles.forEach(function (particle) { byIdMap.set(particle.id, particle); });

    particles.forEach(function (particle) {
      var pos = particlePositions.get(particle.id) || particlePosition(particle);
      var isSelected = selected && selected.type === 'particle' && selected.id === particle.id;
      var dot = el('button', 'hb-dot ' + ageClass(particle.createdAt) + (isSelected ? ' is-selected' : ''));
      if (!(particle.readByAgentIds || []).length) dot.classList.add('hb-dot-unread');
      dot.type = 'button';
      dot.style.left = pos.x + '%';
      dot.style.top = pos.y + '%';
      dot.dataset.focusKey = 'dot-' + particle.id;
      var author = particle.authorLabel || particle.authorType;
      var readNote = (particle.readByAgentIds || []).length ? ', read by an agent' : ', unread by any agent';
      var excerpt = String(particle.content || '').replace(/\s+/g, ' ').trim();
      if (excerpt.length > 90) excerpt = excerpt.slice(0, 90) + '…';
      dot.setAttribute('aria-label', 'Particle by ' + author + ', ' + formatAge(particle.createdAt) + readNote + (excerpt ? ': ' + excerpt : ''));
      bindBoxTip(dot, 'Particle · ' + formatAge(particle.createdAt), particle.content.length > 150 ? particle.content.slice(0, 150) + '…' : particle.content);
      dot.addEventListener('click', function () { hideBoxTip(); particleDetails(particle); });
      dots.appendChild(dot);
    });

    // Interaction lines: each agent's latest particle-read / message / output
    // event, drawn to the particle it touched. Agent-to-agent lines go to the
    // target agent's shape.
    var events = combinedEvents();
    var connected = new Set();
    for (var i = events.length - 1; i >= 0 && connected.size < agents.length; i--) {
      var event = events[i];
      var agentId = event.agentId || event.actorAgentId;
      if (!agentId || connected.has(agentId)) continue;
      var agent = agents.find(function (entry) { return entry.id === agentId; });
      if (!agent) continue;
      var targetPos = null;
      if (event.particleId && byIdMap.has(event.particleId)) {
        targetPos = particlePositions.get(event.particleId) || particlePosition(byIdMap.get(event.particleId));
      }
      if (!targetPos && event.details && event.details.targetAgentId) {
        var target = agents.find(function (entry) { return entry.id === event.details.targetAgentId; });
        if (target) targetPos = clampToCircle(target.position, 43);
      }
      if (!targetPos) continue;
      connected.add(agentId);
      var agentVisualPos = clampToCircle(agent.position, 43);
      var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(agentVisualPos.x));
      line.setAttribute('y1', String(agentVisualPos.y));
      line.setAttribute('x2', String(targetPos.x));
      line.setAttribute('y2', String(targetPos.y));
      lines.appendChild(line);
    }

    agents.forEach(function (agent, index) {
      var visualPos = clampToCircle(agent.position, 43);
      var isSelected = selected && selected.type === 'agent' && selected.id === agent.id;
      var marker = el('button', 'hb-agent-marker' + (isSelected ? ' is-selected' : ''));
      marker.type = 'button';
      marker.style.left = visualPos.x + '%';
      marker.style.top = visualPos.y + '%';
      marker.dataset.status = agent.status;
      marker.dataset.focusKey = 'agent-' + agent.id;
      marker.setAttribute('aria-label', agent.name + ', ' + agent.status + (agent.currentActivity ? ', ' + agent.currentActivity : '') + (isOwner ? '. Owner: drag or use arrow keys to reposition, or set X and Y in Configure.' : ''));
      // Keep shape clip-path / rotation on a child span so label and running pulse are never clipped.
      var shapeNode = el('span', 'hb-agent-shape hb-shape-' + agent.shape);
      if (agent.shape !== 'ring') shapeNode.style.background = agentColor(agent, index);
      else shapeNode.style.borderColor = agentColor(agent, index);
      marker.appendChild(shapeNode);
      var label = el('span', 'hb-agent-label', agent.name);
      marker.appendChild(label);
      bindAgentDrag(marker, agent);
      bindBoxTip(marker, agent.name + ' · ' + agent.status, agent.currentActivity || (agent.nextWakeAt ? 'Waking ' + formatFuture(agent.nextWakeAt) : 'Idle'));
      marker.addEventListener('click', function (event) {
        if (marker.dataset.dragged === 'true') {
          delete marker.dataset.dragged;
          event.preventDefault();
          return;
        }
        hideBoxTip();
        agentDetails(agent);
      });
      layer.appendChild(marker);
    });

    byId('hb-box-empty').hidden = agents.length !== 0;
    var centerOccupied = agents.some(function (entry) {
      var dx = entry.position.x - 50;
      var dy = entry.position.y - 50;
      return Math.sqrt(dx * dx + dy * dy) < 18;
    });
    byId('hb-box-label').hidden = centerOccupied;
    byId('hb-box-label').textContent = (state.habitat && state.habitat.name) || 'Habitat';
    var unread = particles.filter(function (particle) { return !(particle.readByAgentIds || []).length; }).length;
    var summary = agents.length + ' agent' + (agents.length === 1 ? '' : 's') + ', '
      + particles.length + ' particle' + (particles.length === 1 ? '' : 's') + ', '
      + unread + ' unread';
    byId('hb-box-summary').textContent = summary;
    byId('hb-box-text-summary').textContent = summary + '. ' + agents.map(function (agent) {
      return agent.name + ' is ' + agent.status + ' at x=' + agent.position.x + ', y=' + agent.position.y + '.';
    }).join(' ');
  }

  function renderCurrentActivity() {
    var list = byId('hb-current-activity');
    list.replaceChildren();
    var agents = state.agents || [];
    agents.forEach(function (agent) {
      var item = el('li');
      var card = el('button', 'hb-card');
      card.type = 'button';
      card.dataset.focusKey = 'current-' + agent.id;
      var meta = el('div', 'hb-card-meta');
      meta.appendChild(el('span', null, agent.name));
      var status = el('span', 'hb-status hb-status-' + agent.status, agent.status);
      meta.appendChild(status);
      card.appendChild(meta);
      var content = el('p', 'hb-card-content');
      if (agent.currentActivity) {
        content.textContent = agent.currentActivity;
      } else if (agent.status === 'sleeping' && agent.nextWakeAt) {
        content.appendChild(document.createTextNode('Sleeping. Next wake '));
        content.appendChild(wakeSpan(agent.nextWakeAt));
      } else {
        content.textContent = 'Idle';
      }
      card.appendChild(content);
      card.addEventListener('click', function () { agentDetails(agent); });
      item.appendChild(card);
      list.appendChild(item);
    });
    byId('hb-no-agents').hidden = agents.length !== 0;
  }

  function agentActionButton(label, action, agentId) {
    var button = el('button', 'btn btn-outline hb-small', label);
    button.type = 'button';
    button.dataset.action = action;
    button.dataset.agentId = agentId;
    button.dataset.focusKey = 'agent-action-' + action + '-' + agentId;
    return button;
  }

  function renderAgents() {
    var wrap = byId('hb-agent-list');
    wrap.replaceChildren();
    var agents = state.agents || [];
    agents.forEach(function (agent, index) {
      var card = el('article', 'hb-agent-card');
      card.tabIndex = -1;
      card.dataset.focusKey = 'agent-card-' + agent.id;
      var head = el('div', 'hb-agent-card-head');
      var swatch = el('button', 'hb-agent-swatch hb-shape-' + agent.shape);
      swatch.type = 'button';
      if (agent.shape !== 'ring') swatch.style.background = agentColor(agent, index);
      else swatch.style.borderColor = agentColor(agent, index);
      swatch.dataset.focusKey = 'swatch-' + agent.id;
      swatch.setAttribute('aria-label', 'Details for ' + agent.name);
      swatch.addEventListener('click', function () { agentDetails(agent); });
      head.appendChild(swatch);
      head.appendChild(el('span', 'hb-agent-name', agent.name));
      head.appendChild(el('span', 'hb-status hb-status-' + agent.status, agent.status));
      card.appendChild(head);

      var meta = el('p', 'hb-agent-meta');
      meta.textContent = modelLabel(agent) + ' · ' + (agent.unreadCount || 0) + ' unread · x=' + agent.position.x + ', y=' + agent.position.y;
      card.appendChild(meta);
      if (agent.status === 'sleeping' && agent.nextWakeAt) {
        var next = el('p', 'hb-agent-meta', 'Next wake ');
        next.appendChild(wakeSpan(agent.nextWakeAt));
        card.appendChild(next);
      }
      if (agent.currentActivity) card.appendChild(el('p', 'hb-agent-meta', agent.currentActivity));
      if (agent.lastError) card.appendChild(el('p', 'hb-agent-meta', 'Last error: ' + agent.lastError));

      if (isOwner) {
        var actions = el('div', 'hb-agent-actions');
        if (agent.status === 'stopped') actions.appendChild(agentActionButton('Start', 'start', agent.id));
        if (agent.status === 'sleeping' || agent.status === 'running' || agent.status === 'failed') {
          actions.appendChild(agentActionButton('Stop', 'stop', agent.id));
        }
        if (agent.status === 'failed') actions.appendChild(agentActionButton('Retry', 'retry', agent.id));
        if (agent.status === 'sleeping') actions.appendChild(agentActionButton('Wake now', 'wake', agent.id));
        actions.appendChild(agentActionButton('Configure', 'configure', agent.id));
        actions.appendChild(agentActionButton('Details', 'details', agent.id));
        actions.appendChild(agentActionButton('Archive', 'archive', agent.id));
        card.appendChild(actions);
      } else {
        var detailsButton = el('div', 'hb-agent-actions');
        detailsButton.appendChild(agentActionButton('Details', 'details', agent.id));
        card.appendChild(detailsButton);
      }
      wrap.appendChild(card);
    });
    byId('hb-agents-empty').hidden = agents.length !== 0;
    byId('hb-agent-count').textContent = agents.length + ' of ' + (state.habitat ? state.habitat.maxActiveAgents : '–') + ' agents';
    byId('hb-owner-note').textContent = isOwner
      ? 'You own this habitat: you can invite people, configure agents and start or stop them.'
      : 'You are a member: you can view the habitat, add particles and read outputs. Only the owner can invite, configure agents or start and stop them.';
    var targetWrap = byId('hb-particle-target-wrap');
    if (targetWrap) targetWrap.hidden = !isOwner;
    byId('hb-agent-create-details').hidden = !isOwner;
    byId('hb-agent-configure-details').hidden = !isOwner || agents.length === 0;
    byId('hb-settings-details').hidden = !isOwner;
    byId('hb-invite-form').hidden = !isOwner;
    byId('hb-invitations-section').hidden = !isOwner;
    byId('hb-leave').hidden = isOwner;
  }

  function renderWakes() {
    var list = byId('hb-wake-list');
    list.replaceChildren();
    var wakes = state.wakes || [];
    var failures = 0;
    wakes.forEach(function (wake) {
      var agent = (state.agents || []).find(function (entry) { return entry.id === wake.agentId; });
      var stateLabel = WAKE_STATE_LABELS[wake.state] || wake.state;
      if (wake.state === 'failed') failures += 1;
      var item = el('li');
      var card = el('div', 'hb-card');
      var meta = el('div', 'hb-card-meta');
      meta.appendChild(el('span', null, agent ? agent.name : 'Agent'));
      meta.appendChild(el('span', 'hb-status hb-status-' + wake.state, stateLabel));
      card.appendChild(meta);

      if (wake.state === 'failed') {
        card.appendChild(el('p', 'hb-card-content', wake.lastError || 'Wake failed.'));
      } else if (wake.state === 'pending') {
        card.appendChild(el('p', 'hb-card-content', 'Scheduled for ' + formatWhen(wake.scheduledAt) + ' (' + formatFuture(wake.scheduledAt) + ').'));
        if (wake.lastError) card.appendChild(el('p', 'hb-agent-meta', 'Previous attempt: ' + wake.lastError));
      } else if (wake.state === 'running' || wake.state === 'leased') {
        card.appendChild(el('p', 'hb-card-content', wake.state === 'leased'
          ? 'Starting now; waiting for the run lease to begin.'
          : 'Running now, started ' + formatAge(wake.startedAt) + '.'));
      } else if (wake.state === 'completed') {
        card.appendChild(el('p', 'hb-card-content', 'Completed ' + formatAge(wake.completedAt) + '.'));
      } else {
        card.appendChild(el('p', 'hb-card-content', 'Cancelled.'));
      }

      var detail = 'reason: ' + (wake.reason || 'scheduled') + ' · attempt ' + (wake.attempts || 0);
      if (wake.scheduledAt) detail += ' · scheduled ' + formatAge(wake.scheduledAt);
      card.appendChild(el('p', 'hb-agent-meta', detail));

      if (isOwner && wake.state === 'failed' && agent && agent.status !== 'archived' && agent.status !== 'stopped') {
        var retry = el('button', 'btn btn-outline hb-small hb-submit', 'Retry agent');
        retry.type = 'button';
        retry.dataset.focusKey = 'wake-retry-' + wake.id;
        retry.addEventListener('click', function () {
          pendingFocusKey = retry.dataset.focusKey || null;
          retry.disabled = true;
          api('/api/habitat/agents/' + encodeURIComponent(wake.agentId) + '/retry', { method: 'POST' })
            .then(function () { announce('Agent queued for retry.', 'success'); return loadState(false); })
            .catch(function (error) { announce(error.message, 'error'); })
            .finally(function () { retry.disabled = false; });
        });
        card.appendChild(retry);
      }
      item.appendChild(card);
      list.appendChild(item);
    });
    byId('hb-wake-count').textContent = failures
      ? failures + ' failed · ' + wakes.length + ' recent'
      : (wakes.length ? wakes.length + ' recent' : '');
    byId('hb-wakes-empty').hidden = wakes.length !== 0;
  }

  function renderWelcome() {
    var node = byId('hb-welcome');
    if (!node || !state) return;
    var particles = combinedParticles().length;
    var outputs = combinedOutputs().length;
    var stopped = (state.agents || []).find(function (agent) { return agent.status === 'stopped'; });
    var active = (state.agents || []).some(function (agent) { return agent.status !== 'stopped'; });
    node.hidden = !(isOwner && !welcomeDismissed && state.role && particles === 0 && outputs === 0 && !active);
    byId('hb-welcome-start').hidden = !stopped;
  }

  function renderPeople() {
    var list = byId('hb-member-list');
    list.replaceChildren();
    (state.members || []).forEach(function (member) {
      var item = el('li');
      var card = el('div', 'hb-card');
      var meta = el('div', 'hb-card-meta');
      meta.appendChild(el('span', null, member.username));
      meta.appendChild(el('span', null, member.role === 'owner' ? 'Owner' : 'Member'));
      card.appendChild(meta);
      if (isOwner && member.role !== 'owner') {
        var remove = el('button', 'btn btn-outline hb-small', 'Remove');
        remove.type = 'button';
        remove.dataset.focusKey = 'member-remove-' + member.userId;
        remove.addEventListener('click', function () {
          if (!window.confirm('Remove ' + member.username + ' from this habitat?')) return;
          pendingFocusKey = remove.dataset.focusKey || null;
          remove.disabled = true;
          api('/api/habitat/members/' + encodeURIComponent(member.userId), { method: 'DELETE' })
            .then(function () { announce(member.username + ' removed.', 'success'); return loadState(false); })
            .catch(function (error) { announce(error.message, 'error'); })
            .finally(function () { remove.disabled = false; });
        });
        card.appendChild(remove);
      }
      item.appendChild(card);
      list.appendChild(item);
    });

    var invitations = byId('hb-invitation-list');
    invitations.replaceChildren();
    var pending = (state.invitations || []).filter(function (entry) { return entry.status === 'pending'; });
    pending.forEach(function (invitation) {
      var item = el('li');
      var card = el('div', 'hb-card');
      var meta = el('div', 'hb-card-meta');
      meta.appendChild(el('span', null, invitation.inviteeUsername || 'Pending user'));
      meta.appendChild(el('span', null, 'invited ' + formatAge(invitation.createdAt)));
      card.appendChild(meta);
      if (isOwner) {
        var revoke = el('button', 'btn btn-outline hb-small', 'Revoke');
        revoke.type = 'button';
        revoke.dataset.focusKey = 'invite-revoke-' + invitation.id;
        revoke.addEventListener('click', function () {
          pendingFocusKey = revoke.dataset.focusKey || null;
          revoke.disabled = true;
          api('/api/habitat/invitations/' + encodeURIComponent(invitation.id), { method: 'DELETE' })
            .then(function () { announce('Invitation revoked.', 'success'); return loadState(false); })
            .catch(function (error) { announce(error.message, 'error'); })
            .finally(function () { revoke.disabled = false; });
        });
        card.appendChild(revoke);
      }
      item.appendChild(card);
      invitations.appendChild(item);
    });
    byId('hb-invitations-empty').hidden = pending.length !== 0;
  }

  function fillModelSelect(select, selectedChoice) {
    select.replaceChildren();
    (state.models || []).forEach(function (model) {
      var option = el('option', null, model.label + (model.configured ? '' : ' (not configured)'));
      option.value = model.id;
      if (model.id === selectedChoice) option.selected = true;
      select.appendChild(option);
    });
  }

  function fillCapabilityChecks(container, capabilities, checked) {
    container.replaceChildren();
    (capabilities || []).forEach(function (capability) {
      var label = el('label', 'hb-check');
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.value = capability;
      input.checked = (checked || []).includes(capability);
      label.appendChild(input);
      var copy = el('span');
      copy.appendChild(el('span', 'hb-check-text', capabilityLabel(capability)));
      var description = capabilityDescription(capability);
      if (description) copy.appendChild(el('span', 'hb-check-desc', description));
      label.appendChild(copy);
      container.appendChild(label);
    });
  }

  function readCapabilityChecks(container) {
    return Array.from(container.querySelectorAll('input[type="checkbox"]:checked')).map(function (input) {
      return input.value;
    });
  }

  function syncSettingsForm() {
    if (!state || !state.habitat) return;
    if (byId('hb-settings-details').open) return;
    byId('hb-settings-name').value = state.habitat.name || '';
    byId('hb-settings-max-agents').value = state.habitat.maxActiveAgents;
    byId('hb-settings-max-wakes').value = state.habitat.maxWakesPerHour;
    byId('hb-settings-sleep').value = state.habitat.defaultSleepSeconds;
    byId('hb-settings-agent-create').checked = Boolean(state.habitat.agentCreateEnabled);
    fillCapabilityChecks(byId('hb-settings-capabilities'), state.capabilities, state.habitat.allowedAgentCapabilities || []);
  }

  function fillStaticSelectsOnce() {
    fillModelSelect(byId('hb-new-agent-model'));
    fillModelSelect(byId('hb-config-model'));
    fillCapabilityChecks(byId('hb-new-agent-capabilities'), state.capabilities, state.defaultCapabilities);
    fillCapabilityChecks(byId('hb-config-capabilities'), state.capabilities, []);
    bindStylePreview('hb-new-agent');
    bindStylePreview('hb-config');
    byId('hb-new-agent-color').value = nextAgentColor();
    if (styleSync['hb-new-agent']) styleSync['hb-new-agent']();
    syncSettingsForm();
    formsReady = true;
  }

  function renderAgentSelectOptions() {
    if (!formsReady) return;
    // Rebuild the small “visible to” / filter / configure selects only when
    // the agent list actually changes; a live event should not yank a select
    // closed while the owner is using it.
    var signature = (state.agents || []).map(function (agent) {
      return agent.id + ':' + agent.name;
    }).join('|');
    if (signature === agentOptionsSignature) return;
    agentOptionsSignature = signature;
    // Rebuild the small “visible to” / filter / configure selects when agents
    // change, preserving the current choice.
    var target = byId('hb-particle-target');
    var targetValue = target.value;
    target.replaceChildren();
    var everyone = el('option', null, 'Everyone in the habitat');
    everyone.value = '';
    target.appendChild(everyone);
    var eventAgent = byId('hb-filter-event-agent');
    var eventValue = eventAgent.value;
    eventAgent.replaceChildren();
    var anyAgent = el('option', null, 'Any agent');
    anyAgent.value = '';
    eventAgent.appendChild(anyAgent);
    var outputAgent = byId('hb-filter-output-agent');
    var outputValue = outputAgent ? outputAgent.value : '';
    if (outputAgent) {
      outputAgent.replaceChildren();
      var allOutputs = el('option', null, 'All agents');
      allOutputs.value = '';
      outputAgent.appendChild(allOutputs);
    }
    var configSelect = byId('hb-config-agent-select');
    var configValue = byId('hb-config-agent-id').value || (configSelect ? configSelect.value : '');
    if (configSelect) configSelect.replaceChildren();
    (state.agents || []).forEach(function (agent) {
      var option = el('option', null, 'Only ' + agent.name + ' (private)');
      option.value = agent.id;
      target.appendChild(option);
      var filterOption = el('option', null, agent.name);
      filterOption.value = agent.id;
      eventAgent.appendChild(filterOption);
      if (outputAgent) {
        var outputOption = el('option', null, agent.name);
        outputOption.value = agent.id;
        outputAgent.appendChild(outputOption);
      }
      if (configSelect) {
        var configOption = el('option', null, agent.name);
        configOption.value = agent.id;
        configSelect.appendChild(configOption);
      }
    });
    target.value = targetValue;
    eventAgent.value = eventValue;
    if (outputAgent) outputAgent.value = outputValue;
    if (configSelect) {
      var matched = (state.agents || []).find(function (agent) { return agent.id === configValue; });
      if (matched) {
        configSelect.value = matched.id;
      } else if ((state.agents || []).length) {
        configureAgentForm(state.agents[0], true);
      } else {
        byId('hb-config-agent-id').value = '';
        byId('hb-agent-configure-details').open = false;
      }
    }
  }

  function renderAll() {
    if (!state) return;
    // A lost pointer capture can leave the drag latch set. If no marker still
    // carries the dragging class, the gesture is over; let the box draw again.
    if (draggingAgent && !document.querySelector('.hb-agent-marker.is-dragging')) draggingAgent = false;
    // A live reload rebuilds every list; keep the reader's place (scroll and
    // keyboard focus) instead of dumping them back at the top.
    var scrollIds = ['hb-particle-list', 'hb-output-list', 'hb-event-list', 'hb-current-activity'];
    var savedScroll = {};
    scrollIds.forEach(function (id) {
      var node = byId(id);
      if (!node) return;
      savedScroll[id] = node.scrollTop;
    });
    var active = document.activeElement;
    var focusKey = active && active.dataset ? active.dataset.focusKey : null;
    if (!focusKey) focusKey = pendingFocusKey;
    pendingFocusKey = null;

    renderParticles();
    renderOutputs();
    renderEvents();
    renderBox();
    renderCurrentActivity();
    renderAgents();
    renderWakes();
    renderPeople();
    renderWelcome();
    renderAgentSelectOptions();
    syncSettingsForm();
    refreshSelectedDetails();
    var pending = state.pendingParticleCount || 0;
    document.title = (pending ? '(' + pending + ') ' : '') + 'Habitat — Initium';

    scrollIds.forEach(function (id) {
      var node = byId(id);
      if (!node || savedScroll[id] == null) return;
      node.scrollTop = savedScroll[id];
    });
    if (focusKey && (!document.activeElement || document.activeElement === document.body)) {
      var target = document.querySelector('[data-focus-key="' + focusKey.replace(/"/g, '') + '"]');
      if (!target && focusKey.indexOf('agent-action-') === 0) {
        var match = /^agent-action-[a-z]+-(.+)$/.exec(focusKey);
        if (match) target = document.querySelector('[data-focus-key="agent-card-' + match[1].replace(/"/g, '') + '"]');
      }
      if (target) {
        try { target.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    }
  }

  function configureAgentForm(agent, silent) {
    byId('hb-config-agent-id').value = agent.id;
    var configSelect = byId('hb-config-agent-select');
    if (configSelect) configSelect.value = agent.id;
    byId('hb-config-name').value = agent.name;
    byId('hb-config-identity').value = agent.identity || '';
    var modelSelect = byId('hb-config-model');
    if (agent.modelChoice && !Array.from(modelSelect.options).some(function (opt) { return opt.value === agent.modelChoice; })) {
      var extra = el('option', null, modelLabel(agent) + ' (custom)');
      extra.value = agent.modelChoice;
      modelSelect.appendChild(extra);
    }
    modelSelect.value = agent.modelChoice || '';
    byId('hb-config-shape').value = agent.shape;
    byId('hb-config-color').value = hexColor(agent.color || agentColor(agent, agentIndex(agent.id)), '#FF5A1F');
    if (styleSync['hb-config']) styleSync['hb-config']();
    byId('hb-config-x').value = Math.round(agent.position.x);
    byId('hb-config-y').value = Math.round(agent.position.y);
    byId('hb-config-memory').value = agent.memory || '';
    fillCapabilityChecks(byId('hb-config-capabilities'), state.capabilities, agent.capabilities);
    if (!silent) {
      var details = byId('hb-agent-configure-details');
      details.open = true;
      details.scrollIntoView({ block: 'nearest' });
      byId('hb-config-name').focus();
    }
  }

  async function loadState(showLoading) {
    var sequence = ++loadSeq;
    if (showLoading) {
      byId('hb-loading').hidden = false;
      byId('hb-error').hidden = true;
      byId('hb-app').hidden = true;
      byId('hb-invitation').hidden = true;
      byId('hb-forbidden').hidden = true;
    }
    try {
      var data = await api('/api/habitat/state');
      if (sequence !== loadSeq) return data;
      byId('hb-loading').hidden = true;
      byId('hb-error').hidden = true;
      if (data.pendingInvitation && !data.role) {
        stopStream();
        state = data;
        byId('hb-app').hidden = true;
        byId('hb-invitation').hidden = false;
        byId('hb-forbidden').hidden = true;
        setConnection('Invitation pending', 'offline');
        return data;
      }
      state = data;
      refreshFailed = false;
      if (!olderParticles.length) hasMoreOlderParticles = (data.particles || []).length >= 100;
      if (!olderOutputs.length) hasMoreOlderOutputs = (data.outputs || []).length >= 50;
      if (!olderEvents.length) hasMoreOlderEvents = (data.events || []).length >= 100;
      isOwner = Boolean(data.isOwner);
      eventCursor = (data.cursors && data.cursors.events) || 0;
      byId('hb-role').textContent = isOwner ? 'Owner' : 'Member';
      byId('hb-app').hidden = false;
      byId('hb-invitation').hidden = true;
      byId('hb-forbidden').hidden = true;
      if (!formsReady) fillStaticSelectsOnce();
      renderAll();
      if (!streamLive) setConnection(streamPollTimer ? 'Polling…' : 'Connecting…');
      return data;
    } catch (error) {
      if (sequence !== loadSeq) return null;
      byId('hb-loading').hidden = true;
      if (error.code === 'NOT_MEMBER' || error.status === 403) {
        stopStream();
        state = null;
        byId('hb-forbidden').hidden = false;
        byId('hb-invitation').hidden = true;
        byId('hb-error').hidden = true;
        byId('hb-app').hidden = true;
        setConnection('Not a member', 'offline');
        return null;
      }
      if (state && !showLoading) {
        // A background poll or post-action refresh failed. Keep the last
        // known habitat on screen instead of replacing it with a page error.
        if (!refreshFailed) {
          refreshFailed = true;
          announce('Could not refresh the habitat. Showing the last known state.', 'error');
        }
        setConnection(navigator.onLine ? 'Stale' : 'Offline', 'offline');
        return null;
      }
      byId('hb-error-message').textContent = error.message;
      byId('hb-error').hidden = false;
      setConnection(navigator.onLine ? 'Error' : 'Offline', 'offline');
      announce('Could not load the habitat. ' + error.message, 'error');
      return null;
    }
  }

  // ---- live stream (cursor reconnect) ----------------------------------------

  function stopStream() {
    streamGeneration += 1;
    streamLive = false;
    stopStreamPoll();
    if (streamTimer) {
      clearTimeout(streamTimer);
      streamTimer = null;
    }
    if (streamAbort) {
      streamAbort.abort();
      streamAbort = null;
    }
  }

  function scheduleReload() {
    // A background tab still receives the stream, but it does not need to
    // rebuild its DOM for every event. The visibilitychange handler refreshes
    // the whole state when the reader comes back.
    if (document.hidden) return;
    if (reloadTimer) return;
    reloadTimer = setTimeout(function () {
      reloadTimer = null;
      loadState(false);
    }, 250);
  }

  function startStreamPoll() {
    if (streamPollTimer) return;
    streamPollTimer = setInterval(function () {
      if (!streamLive) loadState(false);
    }, 15000);
  }

  function stopStreamPoll() {
    if (streamPollTimer) {
      clearInterval(streamPollTimer);
      streamPollTimer = null;
    }
  }

  function scheduleReconnect(generation) {
    if (generation !== streamGeneration) return;
    streamLive = false;
    startStreamPoll();
    setConnection(navigator.onLine ? 'Reconnecting…' : 'Offline', 'offline');
    if (streamTimer) clearTimeout(streamTimer);
    var delay = reconnectDelay;
    reconnectDelay = Math.min(30000, Math.round(reconnectDelay * 2));
    streamTimer = setTimeout(function () { connectStream(generation); }, delay);
  }

  async function connectStream(generation) {
    if (generation !== streamGeneration) return;
    if (streamAbort) streamAbort.abort();
    var controller = new AbortController();
    streamAbort = controller;
    var timedOut = false;
    var connectTimer = setTimeout(function () { timedOut = true; controller.abort(); }, 12000);
    try {
      var response = await fetch('/api/habitat/events/stream?after=' + encodeURIComponent(String(eventCursor)), {
        credentials: 'same-origin',
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      clearTimeout(connectTimer);
      if (response.status === 401 && !redirected401) {
        redirected401 = true;
        window.location.href = '/login.html';
        return;
      }
      if (response.status === 403 || response.status === 404) {
        // A 403 can be transient (a deploy or a membership change landing
        // mid-request). Refresh access, then retry with backoff instead of
        // killing live updates permanently.
        loadState(false);
        scheduleReconnect(generation);
        return;
      }
      if (!response.ok || !response.body) throw new Error('Stream unavailable (' + response.status + ').');
      reconnectDelay = 2000;
      streamLive = true;
      stopStreamPoll();
      setConnection('Live', 'live');
      var reader = response.body.getReader();
      var decoder = new TextDecoder();
      var buffer = '';
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        buffer += decoder.decode(part.value || new Uint8Array(), { stream: true });
        var blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';
        blocks.forEach(function (block) {
          var dataLine = block.split('\n').find(function (line) { return line.startsWith('data:'); });
          if (!dataLine) return;
          try {
            var payload = JSON.parse(dataLine.slice(5).trim());
            if (payload.type === 'event' && payload.event) {
              if (payload.event.seq > eventCursor) eventCursor = payload.event.seq;
              scheduleReload();
            } else if (payload.type === 'ready' && typeof payload.after === 'number' && payload.after > eventCursor) {
              eventCursor = payload.after;
            }
          } catch { /* keep-alive or partial frame */ }
        });
      }
      scheduleReconnect(generation);
    } catch (error) {
      clearTimeout(connectTimer);
      if (controller.signal.aborted && !timedOut) return;
      scheduleReconnect(generation);
    }
  }

  function startStream() {
    streamGeneration += 1;
    connectStream(streamGeneration);
  }

  // ---- actions ---------------------------------------------------------------

  function handleAgentAction(event) {
    var button = event.target.closest('[data-action]');
    if (!button) return;
    var agentId = button.dataset.agentId;
    var action = button.dataset.action;
    var agent = (state.agents || []).find(function (entry) { return entry.id === agentId; });
    if (!agent) return;
    if (action === 'details') { agentDetails(agent); return; }
    if (action === 'configure') { configureAgentForm(agent); return; }
    var path = null;
    if (action === 'start') path = '/api/habitat/agents/' + encodeURIComponent(agentId) + '/start';
    if (action === 'stop') path = '/api/habitat/agents/' + encodeURIComponent(agentId) + '/stop';
    if (action === 'retry') path = '/api/habitat/agents/' + encodeURIComponent(agentId) + '/retry';
    if (action === 'wake') path = '/api/habitat/agents/' + encodeURIComponent(agentId) + '/wake';
    if (action === 'archive') {
      if (!window.confirm('Archive ' + agent.name + '? The agent leaves the habitat and cannot be restored. Its particles and outputs stay in the habitat.')) return;
      path = '/api/habitat/agents/' + encodeURIComponent(agentId);
    }
    if (!path) return;
    var resultVerb = {
      start: 'started',
      stop: 'stopped',
      retry: 'queued for retry',
      wake: 'woken',
      archive: 'archived',
    }[action] || 'updated';
    pendingFocusKey = button.dataset.focusKey || null;
    button.disabled = true;
    api(path, { method: action === 'archive' ? 'DELETE' : 'POST' })
      .then(function () {
        announce(agent.name + ' ' + resultVerb + '.', 'success');
        return loadState(false);
      })
      .catch(function (error) { announce(error.message, 'error'); })
      .finally(function () { button.disabled = false; });
  }

  function setFormStatus(id, message, isError) {
    var node = byId(id);
    node.textContent = message || '';
    if (isError) node.dataset.error = 'true';
    else delete node.dataset.error;
  }

  function bindEvents() {
    byId('hb-retry-load').addEventListener('click', function () { loadState(true); });

    byId('hb-welcome-dismiss').addEventListener('click', function () {
      welcomeDismissed = true;
      try { localStorage.setItem('initium-habitat-welcome-off', '1'); } catch { /* private mode */ }
      renderWelcome();
    });
    byId('hb-welcome-input').addEventListener('click', function () {
      var tab = byId('hb-tab-input');
      if (tab && window.innerWidth <= 980) tab.click();
      var input = byId('hb-particle-content');
      input.focus({ preventScroll: true });
      input.scrollIntoView({ block: 'center' });
    });
    byId('hb-welcome-start').addEventListener('click', function () {
      var button = this;
      var agent = (state && state.agents || []).find(function (entry) { return entry.status === 'stopped'; });
      if (!agent) return;
      button.disabled = true;
      api('/api/habitat/agents/' + encodeURIComponent(agent.id) + '/start', { method: 'POST' })
        .then(function () {
          announce(agent.name + ' started.', 'success');
          return loadState(false);
        })
        .catch(function (error) { announce(error.message, 'error'); })
        .finally(function () { button.disabled = false; });
    });

    byId('hb-invitation-accept').addEventListener('click', function () {
      this.disabled = true;
      api('/api/habitat/invitations/accept', { method: 'POST' })
        .then(function () { return loadState(true); })
        .then(function () {
          if (state && state.role) startStream();
          announce('Welcome to the habitat.', 'success');
        })
        .catch(function (error) { announce(error.message, 'error'); })
        .finally(() => { byId('hb-invitation-accept').disabled = false; });
    });
    byId('hb-invitation-decline').addEventListener('click', function () {
      if (!window.confirm('Decline this invitation? The owner can invite you again later.')) return;
      var button = this;
      button.disabled = true;
      api('/api/habitat/invitations/decline', { method: 'POST' })
        .then(function () {
          announce('Invitation declined.', 'success');
          return loadState(false);
        })
        .catch(function (error) { announce(error.message, 'error'); })
        .finally(function () { button.disabled = false; });
    });

    var particleContent = byId('hb-particle-content');
    function updateParticleCount() {
      byId('hb-particle-count').textContent = particleContent.value.length + ' / 8000 characters';
    }
    particleContent.addEventListener('input', updateParticleCount);
    updateParticleCount();

    byId('hb-filter-output-agent').addEventListener('change', renderOutputs);

    byId('hb-particle-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var content = byId('hb-particle-content').value.trim();
      if (!content) return;
      var target = byId('hb-particle-target').value || undefined;
      var targetLabel = 'everyone in the habitat';
      if (target) {
        var targetAgent = (state.agents || []).find(function (entry) { return entry.id === target; });
        targetLabel = targetAgent ? targetAgent.name : 'one agent';
      }
      var submit = this.querySelector('button[type="submit"]');
      submit.disabled = true;
      setFormStatus('hb-particle-status', 'Adding…');
      api('/api/habitat/particles', Object.assign({ method: 'POST' }, jsonOptions({ content: content, targetAgentId: target })))
        .then(function () {
          byId('hb-particle-content').value = '';
          byId('hb-particle-target').value = '';
          updateParticleCount();
          setFormStatus('hb-particle-status', target
            ? 'Particle added privately to ' + targetLabel + '. It stays in the habitat permanently.'
            : 'Particle added for everyone. Particles stay in the habitat permanently and track reads per agent.');
          announce(target ? 'Particle added privately.' : 'Particle added.', 'success');
          return loadState(false);
        })
        .then(function () { byId('hb-particle-content').focus({ preventScroll: true }); })
        .catch(function (error) { setFormStatus('hb-particle-status', error.message, true); })
        .finally(function () { submit.disabled = false; });
    });

    ['hb-filter-query', 'hb-filter-author', 'hb-filter-read'].forEach(function (id) {
      byId(id).addEventListener('input', renderParticles);
      byId(id).addEventListener('change', renderParticles);
    });
    ['hb-filter-event-kind', 'hb-filter-event-agent'].forEach(function (id) {
      byId(id).addEventListener('change', renderEvents);
    });

    byId('hb-particles-older').addEventListener('click', function () {
      var particles = combinedParticles();
      if (!particles.length) return;
      var before = particles[0].seq;
      var button = this;
      button.disabled = true;
      button.textContent = 'Loading…';
      api('/api/habitat/particles?before=' + encodeURIComponent(String(before)) + '&limit=100')
        .then(function (data) {
          var loaded = data.particles || [];
          loaded.forEach(function (particle) {
            if (!olderParticles.some(function (entry) { return entry.id === particle.id; })) olderParticles.push(particle);
          });
          if (loaded.length < 100) hasMoreOlderParticles = false;
          renderParticles();
          renderBox();
          var list = byId('hb-particle-list');
          list.scrollTop = list.scrollHeight;
        })
        .catch(function (error) { announce(error.message, 'error'); })
        .finally(function () {
          button.disabled = false;
          button.textContent = 'Load older particles';
        });
    });

    var outputsOlderBtn = byId('hb-outputs-older');
    if (outputsOlderBtn) {
      outputsOlderBtn.addEventListener('click', function () {
        var outputs = combinedOutputs();
        if (!outputs.length) return;
        var before = outputs[0].seq;
        outputsOlderBtn.disabled = true;
        outputsOlderBtn.textContent = 'Loading…';
        api('/api/habitat/outputs?before=' + encodeURIComponent(String(before)) + '&limit=50')
          .then(function (data) {
            var loaded = data.outputs || [];
            loaded.forEach(function (output) {
              if (!olderOutputs.some(function (entry) { return entry.id === output.id; })) olderOutputs.push(output);
            });
            if (loaded.length < 50) hasMoreOlderOutputs = false;
            renderOutputs();
            var list = byId('hb-output-list');
            list.scrollTop = list.scrollHeight;
          })
          .catch(function (error) { announce(error.message, 'error'); })
          .finally(function () {
            outputsOlderBtn.disabled = false;
            outputsOlderBtn.textContent = 'Load older outputs';
          });
      });
    }

    byId('hb-events-older').addEventListener('click', function () {
      var events = combinedEvents();
      if (!events.length) return;
      var before = events[0].seq;
      var button = this;
      button.disabled = true;
      button.textContent = 'Loading…';
      api('/api/habitat/events?before=' + encodeURIComponent(String(before)) + '&limit=100')
        .then(function (data) {
          var loaded = data.events || [];
          loaded.forEach(function (event) {
            if (!olderEvents.some(function (entry) { return entry.seq === event.seq; })) olderEvents.push(event);
          });
          if (loaded.length < 100) hasMoreOlderEvents = false;
          renderEvents();
          renderBox();
          var list = byId('hb-event-list');
          list.scrollTop = list.scrollHeight;
        })
        .catch(function (error) { announce(error.message, 'error'); })
        .finally(function () {
          button.disabled = false;
          button.textContent = 'Load older activity';
        });
    });

    byId('hb-agent-list').addEventListener('click', handleAgentAction);
    byId('hb-detail-close').addEventListener('click', function () {
      clearDetails();
      renderBox();
    });

    byId('hb-agent-create-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var submit = this.querySelector('button[type="submit"]');
      submit.disabled = true;
      setFormStatus('hb-agent-create-status', 'Creating…');
      api('/api/habitat/agents', Object.assign({ method: 'POST' }, jsonOptions({
        name: byId('hb-new-agent-name').value.trim(),
        identity: byId('hb-new-agent-identity').value,
        memory: byId('hb-new-agent-memory').value,
        modelChoice: byId('hb-new-agent-model').value,
        shape: byId('hb-new-agent-shape').value,
        color: byId('hb-new-agent-color').value,
        capabilities: readCapabilityChecks(byId('hb-new-agent-capabilities')),
      })))
        .then(function () {
          byId('hb-new-agent-name').value = '';
          byId('hb-new-agent-identity').value = '';
          byId('hb-new-agent-memory').value = '';
          fillCapabilityChecks(byId('hb-new-agent-capabilities'), state.capabilities, state.defaultCapabilities);
          setFormStatus('hb-agent-create-status', 'Agent created (stopped). Start it when ready.');
          announce('Agent created.', 'success');
          return loadState(false);
        })
        .then(function () {
          byId('hb-new-agent-color').value = nextAgentColor();
          if (styleSync['hb-new-agent']) styleSync['hb-new-agent']();
          byId('hb-new-agent-name').focus({ preventScroll: true });
        })
        .catch(function (error) { setFormStatus('hb-agent-create-status', error.message, true); })
        .finally(function () { submit.disabled = false; });
    });

    var configSelect = byId('hb-config-agent-select');
    if (configSelect) {
      configSelect.addEventListener('change', function () {
        var chosen = (state && state.agents || []).find(function (entry) { return entry.id === configSelect.value; });
        if (chosen) configureAgentForm(chosen, true);
      });
    }

    byId('hb-agent-configure-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var agentId = byId('hb-config-agent-id').value;
      if (!agentId) {
        setFormStatus('hb-agent-configure-status', 'Select an agent to configure first.', true);
        return;
      }
      var submit = this.querySelector('button[type="submit"]');
      submit.disabled = true;
      setFormStatus('hb-agent-configure-status', 'Saving…');
      api('/api/habitat/agents/' + encodeURIComponent(agentId), Object.assign({ method: 'PATCH' }, jsonOptions({
        name: byId('hb-config-name').value.trim(),
        identity: byId('hb-config-identity').value,
        memory: byId('hb-config-memory').value,
        modelChoice: byId('hb-config-model').value,
        shape: byId('hb-config-shape').value,
        color: byId('hb-config-color').value,
        position: { x: Number(byId('hb-config-x').value), y: Number(byId('hb-config-y').value) },
        capabilities: readCapabilityChecks(byId('hb-config-capabilities')),
      })))
        .then(function () {
          setFormStatus('hb-agent-configure-status', 'Saved.');
          announce('Agent saved.', 'success');
          return loadState(false);
        })
        .then(function () { byId('hb-config-name').focus({ preventScroll: true }); })
        .catch(function (error) { setFormStatus('hb-agent-configure-status', error.message, true); })
        .finally(function () { submit.disabled = false; });
    });

    byId('hb-invite-form').addEventListener('submit', function (event) {
      event.preventDefault();
      var username = byId('hb-invite-username').value.trim();
      if (!username) return;
      setFormStatus('hb-invite-status', 'Inviting…');
      api('/api/habitat/invitations', Object.assign({ method: 'POST' }, jsonOptions({ username: username })))
        .then(function () {
          byId('hb-invite-username').value = '';
          setFormStatus('hb-invite-status', 'Invitation sent. They accept it from their habitat page.');
          return loadState(false);
        })
        .then(function () { byId('hb-invite-username').focus({ preventScroll: true }); })
        .catch(function (error) { setFormStatus('hb-invite-status', error.message, true); });
    });

    byId('hb-leave').addEventListener('click', function () {
      if (!window.confirm('Leave this habitat? You can only return if the owner invites you again.')) return;
      api('/api/habitat/leave', { method: 'POST' })
        .then(function () { loadState(false); })
        .catch(function (error) { announce(error.message, 'error'); });
    });

    byId('hb-settings-form').addEventListener('submit', function (event) {
      event.preventDefault();
      setFormStatus('hb-settings-status', 'Saving…');
      api('/api/habitat', Object.assign({ method: 'PATCH' }, jsonOptions({
        name: byId('hb-settings-name').value.trim(),
        maxActiveAgents: Number(byId('hb-settings-max-agents').value),
        maxWakesPerHour: Number(byId('hb-settings-max-wakes').value),
        defaultSleepSeconds: Number(byId('hb-settings-sleep').value),
        agentCreateEnabled: byId('hb-settings-agent-create').checked,
        allowedAgentCapabilities: readCapabilityChecks(byId('hb-settings-capabilities')),
      })))
        .then(function () {
          setFormStatus('hb-settings-status', 'Saved.');
          return loadState(false);
        })
        .then(function () { byId('hb-settings-name').focus({ preventScroll: true }); })
        .catch(function (error) { setFormStatus('hb-settings-status', error.message, true); });
    });

    var themeToggle = byId('hb-theme-toggle');
    function syncThemeToggle() {
      var dark = document.documentElement.getAttribute('data-theme') === 'dark';
      themeToggle.textContent = dark ? 'Light' : 'Dark';
      themeToggle.setAttribute('aria-pressed', String(dark));
    }
    syncThemeToggle();

    var motionToggle = byId('hb-motion-toggle');
    function applyMotion(on) {
      motionOn = on;
      document.body.classList.toggle('is-motion-off', !on);
      motionToggle.setAttribute('aria-pressed', String(on));
      motionToggle.textContent = on ? 'Motion on' : 'Motion off';
      try { localStorage.setItem('initium-habitat-motion', on ? 'on' : 'off'); } catch { /* private mode */ }
    }
    var storedMotion = null;
    try { storedMotion = localStorage.getItem('initium-habitat-motion'); } catch { /* private mode */ }
    applyMotion(storedMotion
      ? storedMotion === 'on'
      : !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches));
    motionToggle.addEventListener('click', function () { applyMotion(!motionOn); });

    themeToggle.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      if (typeof window.initiumSetThemeCookie === 'function') window.initiumSetThemeCookie(next);
      syncThemeToggle();
    });

    var tabs = Array.from(document.querySelectorAll('[data-tab]'));
    function applyMobilePanel() {
      var panels = Array.from(document.querySelectorAll('[data-panel]'));
      if (window.innerWidth > 980) {
        panels.forEach(function (panel) { panel.hidden = false; });
        return;
      }
      var active = tabs.find(function (tab) { return tab.getAttribute('aria-selected') === 'true'; }) || tabs[0];
      var activeName = active ? active.dataset.tab : 'box';
      panels.forEach(function (panel) { panel.hidden = panel.dataset.panel !== activeName; });
      if (activeName === 'box' && state) {
        requestAnimationFrame(function () { if (state) renderBox(); });
      }
    }
    tabs.forEach(function (tab, index) {
      tab.tabIndex = index === 0 ? 0 : -1;
      tab.addEventListener('click', function () {
        tabs.forEach(function (entry) {
          entry.setAttribute('aria-selected', 'false');
          entry.tabIndex = -1;
        });
        tab.setAttribute('aria-selected', 'true');
        tab.tabIndex = 0;
        applyMobilePanel();
      });
      tab.addEventListener('keydown', function (event) {
        var nextIndex = null;
        if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = tabs.length - 1;
        else if (event.key === 'ArrowRight') nextIndex = index + 1;
        else if (event.key === 'ArrowLeft') nextIndex = index - 1;
        if (nextIndex == null) return;
        event.preventDefault();
        if (nextIndex < 0) nextIndex = tabs.length - 1;
        if (nextIndex >= tabs.length) nextIndex = 0;
        tabs[nextIndex].click();
        tabs[nextIndex].focus();
      });
    });
    window.addEventListener('resize', applyMobilePanel);
    applyMobilePanel();

    window.addEventListener('online', function () {
      if (!state || !state.role) return;
      setConnection('Connecting…');
      announce('Back online. Reconnecting habitat events.', 'success');
      startStream();
      loadState(false);
    });
    window.addEventListener('offline', function () {
      setConnection('Offline', 'offline');
      announce('You are offline. The habitat history is safe on the server.');
    });
    window.addEventListener('scroll', hideBoxTip, true);
    window.addEventListener('resize', hideBoxTip);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state) loadState(false);
    });
  }

  bindEvents();
  // Relative ages ("3m ago") refresh in place without a re-render.
  setInterval(function () {
    document.querySelectorAll('[data-age-ts]').forEach(function (node) {
      node.textContent = formatAge(node.dataset.ageTs);
    });
    document.querySelectorAll('[data-wake-ts]').forEach(function (node) {
      node.textContent = formatFuture(node.dataset.wakeTs);
    });
  }, 30000);
  loadState(true).then(function () {
    if (state && state.role) startStream();
    else if (state && state.pendingInvitation) setConnection('Invitation pending', 'offline');
  });
})();
