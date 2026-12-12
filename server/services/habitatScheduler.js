const crypto = require('crypto');
const db = require('../db/client');
const habitat = require('./habitatService');
const { runAgentModel } = require('./habitatModel');
const usageService = require('./usageService');

// The habitat scheduler. It assigns no mandatory tasks: a wake only invites
// an agent to look at the shared environment and decide for itself what (if
// anything) to do, including sleeping again. Wakes are durable rows claimed
// under a lease, so a restart mid-cycle resumes or safely reclaims the work,
// and the hourly cap + bounded retries keep resource use in check.

function envInt(name, fallback, min, max) {
  const value = Math.round(Number(process.env[name]));
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(min, value));
}

function tickMs() { return envInt('HABITAT_SCHEDULER_TICK_MS', 1000, 100, 60000); }
function leaseMs() { return envInt('HABITAT_WAKE_LEASE_MS', 300000, 30000, 1800000); }
function maxWakeAttempts() { return envInt('HABITAT_MAX_WAKE_ATTEMPTS', 3, 1, 10); }
function retryBaseMs() { return envInt('HABITAT_RETRY_BASE_MS', 30000, 1000, 600000); }
function maxActionsPerCycle() { return envInt('HABITAT_MAX_ACTIONS_PER_CYCLE', 4, 1, 8); }
function maxOutputTokens() { return envInt('HABITAT_MAX_OUTPUT_TOKENS', 2000, 200, 32000); }

const INSTANCE_ID = crypto.randomUUID();

let timer = null;
let tickInFlight = null;

// User-safe failure text for events/agent.last_error. Provider bodies and
// credential-shaped detail never reach habitat history.
function safeErrorMessage(error) {
  if (!error) return 'The wake cycle failed.';
  if (error.code === 'AGENT_STOPPED') return 'The agent was stopped during its cycle.';
  if (error.code === 'MODEL_UNAVAILABLE') return 'The habitat model is not configured on this server.';
  if (error.code === 'TIMEOUT') return 'The model request timed out.';
  if (error.code === 'EMPTY_RESPONSE') return 'The model returned an empty response.';
  const status = Number(error.upstreamStatus);
  if (status === 401 || status === 403) return 'The model provider rejected the server credentials.';
  if (status === 429) return 'The model provider rate-limited the request.';
  if (status >= 500) return 'The model provider is temporarily unavailable.';
  if (status >= 400) return 'The model provider could not process the request.';
  return 'The wake cycle failed.';
}

function stoppedError() {
  const error = new Error('Agent stopped during its cycle.');
  error.code = 'AGENT_STOPPED';
  return error;
}

async function renewLease(wakeId, agentId, now) {
  const expires = new Date(now.getTime() + leaseMs()).toISOString();
  const stamp = now.toISOString();
  const wakeResult = await db.execute({
    sql: `UPDATE habitat_wakes SET lease_expires_at = ?, updated_at = ?
           WHERE id = ? AND state IN ('leased', 'running')`,
    args: [expires, stamp, wakeId],
  });
  if (wakeResult.rowsAffected) {
    await db.execute({
      sql: 'UPDATE habitat_agents SET lease_owner = ?, lease_expires_at = ?, updated_at = ? WHERE id = ?',
      args: [INSTANCE_ID, expires, stamp, agentId],
    });
  }
  return wakeResult.rowsAffected > 0;
}

async function reclaimExpiredLeases(now) {
  const stamp = now.toISOString();
  const result = await db.execute({
    sql: `SELECT w.*, a.name AS agent_name, a.status AS agent_status, a.habitat_id AS agent_habitat_id
            FROM habitat_wakes w JOIN habitat_agents a ON a.id = w.agent_id
           WHERE w.state IN ('leased', 'running')
             AND w.lease_expires_at IS NOT NULL AND w.lease_expires_at < ?
           ORDER BY w.lease_expires_at ASC LIMIT 20`,
    args: [stamp],
  });
  let reclaimed = 0;
  for (const row of result.rows) {
    if (row.agent_status === 'stopped' || row.agent_status === 'archived') {
      await db.execute({
        sql: `UPDATE habitat_wakes SET state = 'cancelled', lease_owner = NULL, lease_expires_at = NULL,
                   completed_at = ?, updated_at = ?
             WHERE id = ? AND state IN ('leased', 'running')`,
        args: [stamp, stamp, row.id],
      });
      reclaimed += 1;
      continue;
    }
    const attempts = Number(row.attempts) || 0;
    const exhausted = attempts >= maxWakeAttempts();
    if (exhausted) {
      await db.execute({
        sql: `UPDATE habitat_wakes SET state = 'failed', lease_owner = NULL, lease_expires_at = NULL,
                   last_error = ?, completed_at = ?, updated_at = ?
             WHERE id = ? AND state IN ('leased', 'running')`,
        args: ['Interrupted wake recovered after restart but exhausted its attempts.', stamp, stamp, row.id],
      });
      if (row.agent_status === 'running' || row.agent_status === 'sleeping') {
        await habitat.updateAgentRow(row.agent_id, {
          status: 'failed',
          currentActivity: 'Failed — the operator can retry this agent',
          lastError: 'Interrupted wake exhausted its attempts.',
          nextWakeAt: null,
          at: now,
        });
      }
      await habitat.recordEvent(row.habitat_id, {
        kind: 'agent_failed',
        actorType: 'system',
        agentId: row.agent_id,
        message: `${row.agent_name || 'An agent'} failed after an interrupted wake. The operator can retry it.`,
        details: { wakeId: row.id, attempts, recovered: true },
        at: now,
      });
    } else {
      await db.execute({
        sql: `UPDATE habitat_wakes SET state = 'pending', scheduled_at = ?, lease_owner = NULL,
                   lease_expires_at = NULL, started_at = NULL, updated_at = ?
             WHERE id = ? AND state IN ('leased', 'running')`,
        args: [stamp, stamp, row.id],
      });
      if (row.agent_status === 'running' || row.agent_status === 'sleeping') {
        await habitat.updateAgentRow(row.agent_id, {
          status: 'sleeping',
          currentActivity: 'Recovered after restart — waiting to wake',
          nextWakeAt: stamp,
          at: now,
        });
      }
      await habitat.recordEvent(row.habitat_id, {
        kind: 'wake_reclaimed',
        actorType: 'system',
        agentId: row.agent_id,
        message: `${row.agent_name || 'An agent'}'s interrupted wake was reclaimed after a restart.`,
        details: { wakeId: row.id, attempts },
        at: now,
      });
    }
    reclaimed += 1;
  }
  return reclaimed;
}

async function hourlyCapDeferral(habitatRow, agentId, now) {
  const since = new Date(now.getTime() - 3600000).toISOString();
  const result = await db.execute({
    sql: `SELECT COUNT(*) AS total, MIN(started_at) AS earliest
            FROM habitat_wakes
           WHERE agent_id = ? AND started_at IS NOT NULL AND started_at >= ?
             AND state IN ('leased', 'running', 'completed', 'failed')`,
    args: [agentId, since],
  });
  const row = result.rows[0] || {};
  const count = Number(row.total) || 0;
  if (count < habitatRow.maxWakesPerHour) return null;
  const earliest = row.earliest ? new Date(row.earliest).getTime() : now.getTime();
  const deferUntil = new Date(Math.max(earliest + 3600000, now.getTime()) + 1000);
  return { count, deferUntil };
}

async function claimWake(wakeId, now) {
  const stamp = now.toISOString();
  const expires = new Date(now.getTime() + leaseMs()).toISOString();
  const result = await db.execute({
    sql: `UPDATE habitat_wakes
             SET state = 'leased', lease_owner = ?, lease_expires_at = ?,
                 attempts = attempts + 1, started_at = ?, updated_at = ?
           WHERE id = ? AND state = 'pending' AND scheduled_at <= ?`,
    args: [INSTANCE_ID, expires, stamp, stamp, wakeId, stamp],
  });
  if (!result.rowsAffected) return null;
  const wakeResult = await db.execute({ sql: 'SELECT * FROM habitat_wakes WHERE id = ?', args: [wakeId] });
  return wakeResult.rows[0] || null;
}

function unwrapJsonFence(text) {
  const trimmed = String(text || '').trim();
  const match = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

function tryParseJsonDecision(text) {
  const candidate = unwrapJsonFence(text);
  if (!candidate.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(candidate);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.output == null && parsed.content == null && parsed.sleepSeconds == null
      && parsed.sleep_seconds == null && parsed.summary == null && parsed.action == null) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function buildObservation(habitatRow, agent, wake) {
  const canReadParticles = agent.capabilities.includes('particle_read');
  const [particles, outputs, agents, events] = await Promise.all([
    canReadParticles ? habitat.listParticlesForAgent(agent.id, { limit: 25 }) : Promise.resolve([]),
    habitat.listOutputs(habitatRow.id, { limit: 10 }),
    habitat.listAgents(habitatRow.id),
    habitat.latestEvents(habitatRow.id, 10),
  ]);
  const unread = canReadParticles ? particles.filter((particle) => !particle.readByAgentIds.includes(agent.id)) : [];
  const snapshotSeq = particles.length ? particles[particles.length - 1].seq : 0;
  const lines = [];
  lines.push(`You are ${agent.name} (id=${agent.id}), an agent in the shared Gray Box habitat.`);
  if (wake && wake.reason) lines.push(`Wake reason: ${wake.reason}.`);
  if (agent.identity) lines.push(`Identity: ${agent.identity}`);
  lines.push(`Your capabilities: ${agent.capabilities.length ? agent.capabilities.join(', ') : '(none)'}.`);
  lines.push(`Your position in the Gray Box: x=${agent.position.x}, y=${agent.position.y} (percentages).`);
  if (agent.memory) lines.push(`Your memory:\n${agent.memory}`);
  lines.push('');
  if (canReadParticles) {
    lines.push('Recent particles (newest last). Particles never disappear; unread ones are marked:');
    if (!particles.length) lines.push('(no particles yet)');
    for (const particle of particles) {
      const marker = particle.readByAgentIds.includes(agent.id) ? 'read' : 'unread';
      const target = particle.visibility === 'agent' ? ` (private to ${particle.targetAgentId === agent.id ? 'you' : 'another agent'})` : '';
      lines.push(`- [${marker}] ${particle.authorLabel || particle.authorType} at ${particle.createdAt}: ${particle.content}${target}`);
    }
  } else {
    lines.push('Particle reading is not enabled for you (particle_read is not one of your capabilities). Do not claim to have read particles.');
  }
  lines.push('');
  lines.push('Recent outputs:');
  if (!outputs.length) lines.push('(no outputs yet)');
  for (const output of outputs) lines.push(`- ${output.title} by ${output.authorLabel || 'unknown'} (${output.createdAt})`);
  lines.push('');
  lines.push('Other agents:');
  const others = agents.filter((other) => other.id !== agent.id);
  if (!others.length) lines.push('(none yet)');
  for (const other of others) {
    lines.push(`- ${other.name} [id=${other.id}] (${other.status}) at x=${other.position.x}, y=${other.position.y}${other.currentActivity ? ` — ${other.currentActivity}` : ''}`);
  }
  lines.push('');
  lines.push(`Unread particles for you: ${unread.length}. Recent activity kinds: ${events.map((event) => event.kind).join(', ') || '(none)'}.`);
  return { text: lines.join('\n'), unreadIds: unread.map((particle) => particle.id), snapshotSeq };
}

function buildSystemPrompt(habitatRow, agent) {
  return [
    agent.identity || `You are ${agent.name}, an agent living in a shared habitat (the Gray Box) with people and other agents.`,
    'Particles are the shared inputs in this habitat; they persist and are never deleted. Outputs are finished work you publish for readers.',
    'Observe the particles, outputs and other agents above. Decide for yourself what matters and what to prioritize — nobody has assigned you a mandatory task. You may act, collaborate with other agents, write a particle or output, or simply do nothing this cycle.',
    'Use tools for habitat actions. You have no shell, file or external tools, and no tool outside this list will work. Validate nothing yourself: the habitat checks your capabilities on every call.',
    'create_agent starts a new agent stopped (the operator starts it) and only within the habitat boundaries: capabilities must be ones you hold and that the habitat allows. Never request shell or external capabilities.',
    'When you are done deciding this cycle, call sleep with sleepSeconds for how long you want to sleep (you may be woken earlier by new input) and a short summary. Do not sleep in a way that ignores urgent unread particles without a reason.',
  ].filter(Boolean).join('\n');
}

async function recordModelCall({ habitatRow, agent, wakeId, result, error, durationMs }) {
  const details = {
    wakeId,
    transport: result ? result.transport : null,
    provider: result ? result.provider : null,
    model: result ? result.modelId : agent.model.model,
    durationMs,
    ...(result && result.usage ? {
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
      reasoningTokens: result.usage.reasoningTokens || 0,
      estimated: Boolean(result.usage.estimated),
    } : {}),
    ...(result && result.toolCalls ? { toolNames: result.toolCalls.map((call) => call.name) } : {}),
    ...(error ? {
      error: safeErrorMessage(error),
      code: error.code || null,
      upstreamStatus: Number(error.upstreamStatus) || null,
    } : {}),
  };
  await habitat.recordEvent(habitatRow.id, {
    kind: 'model_call',
    actorType: 'agent',
    actorAgentId: agent.id,
    actorLabel: agent.name,
    agentId: agent.id,
    message: error
      ? `${agent.name}'s model call failed (${agent.model.model}).`
      : `${agent.name} called ${agent.model.model}.`,
    details,
  });
  if (result && result.usage) {
    const modelKey = result.transport === 'responses'
      ? `habitat-responses:${result.modelId}`
      : `${result.provider}:${result.modelId}`;
    usageService.addUsage(habitatRow.ownerUserId, modelKey, result.usage.inputTokens, result.usage.outputTokens)
      .catch((usageError) => console.error('Failed to save habitat usage:', usageError.message));
  }
}

async function executeCycle({ habitatRow, agent, wake, now }) {
  const observation = await buildObservation(habitatRow, agent, wake);
  const messages = [
    { role: 'system', content: buildSystemPrompt(habitatRow, agent) },
    { role: 'user', content: observation.text },
  ];
  const tools = habitat.buildAgentTools(agent.capabilities);
  const limit = maxActionsPerCycle();
  let actions = 0;
  let outputsCreated = 0;
  let modelCalls = 0;
  let decision = null;
  let modelResponded = false;

  for (let round = 0; round <= limit; round++) {
    const current = await habitat.getAgent(agent.id);
    if (!current || current.status !== 'running') throw stoppedError();
    if (round > 0) {
      const renewed = await renewLease(wake.id, agent.id, new Date());
      if (!renewed) throw stoppedError();
    }
    const startedAt = Date.now();
    let result;
    try {
      result = await runAgentModel({
        modelConfig: current.model,
        messages,
        tools,
        maxTokens: maxOutputTokens(),
        sessionId: `habitat:${agent.id}`,
      });
    } catch (error) {
      await recordModelCall({ habitatRow, agent: current, wakeId: wake.id, error, durationMs: Date.now() - startedAt });
      throw error;
    }
    modelCalls += 1;
    modelResponded = true;
    await recordModelCall({ habitatRow, agent: current, wakeId: wake.id, result, durationMs: Date.now() - startedAt });

    if (!result.toolCalls || !result.toolCalls.length) {
      const text = result.content ? String(result.content).trim() : '';
      const parsed = tryParseJsonDecision(text);
      if (parsed) {
        const outputText = parsed.output || parsed.content;
        if (outputText && current.capabilities.includes('output_write')) {
          const output = await habitat.createOutput({
            habitatId: habitatRow.id,
            agentId: agent.id,
            authorLabel: agent.name,
            title: typeof parsed.title === 'string' ? parsed.title : '',
            content: String(outputText),
          });
          outputsCreated += 1;
          decision = { summary: parsed.summary || `Produced ${output.title}` };
        } else {
          decision = { summary: parsed.summary || '' };
        }
        if (parsed.sleepSeconds != null) decision.sleepSeconds = Number(parsed.sleepSeconds);
        if (parsed.sleep_seconds != null) decision.sleepSeconds = Number(parsed.sleep_seconds);
      } else if (text) {
        if (current.capabilities.includes('output_write')) {
          await habitat.createOutput({
            habitatId: habitatRow.id,
            agentId: agent.id,
            authorLabel: agent.name,
            content: text,
          });
          outputsCreated += 1;
        }
        decision = { summary: 'Published a response as an output.' };
      } else {
        decision = { summary: 'Observed the habitat and did nothing.' };
      }
      break;
    }

    messages.push({ role: 'assistant', content: result.content || null, toolCalls: result.toolCalls });
    let finish = false;
    // Always append a tool result for every toolCall in the assistant message
    // so subsequent rounds never send orphaned function_call items.
    for (const call of result.toolCalls) {
      const isSleep = call.name === 'sleep' || call.name === 'finish_cycle';
      let toolResult;
      if (finish) {
        toolResult = { skipped: true, reason: 'Cycle already finished by sleep.' };
      } else if (call.argsError) {
        await habitat.recordEvent(habitatRow.id, {
          kind: 'tool_failed',
          actorType: 'agent',
          actorAgentId: agent.id,
          actorLabel: agent.name,
          agentId: agent.id,
          message: `${agent.name}'s ${call.name} call had invalid arguments.`,
          details: { tool: call.name, error: call.argsError },
        });
        toolResult = { error: `${call.argsError} Send the arguments again as a JSON object.` };
      } else if (isSleep) {
        toolResult = await habitat.executeAgentTool(agent.id, 'sleep', call.args, { habitatId: habitatRow.id, wakeId: wake.id });
        if (!toolResult.error) {
          decision = { sleepSeconds: toolResult.sleepSeconds, summary: toolResult.summary || '' };
          finish = true;
        }
      } else if (actions >= limit) {
        toolResult = { error: 'Cycle action limit reached. Call sleep to finish this cycle.' };
      } else {
        actions += 1;
        toolResult = await habitat.executeAgentTool(agent.id, call.name, call.args, { habitatId: habitatRow.id, wakeId: wake.id });
      }
      if (call.name === 'write_output' && toolResult && toolResult.outputId) outputsCreated += 1;
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        content: JSON.stringify(toolResult),
      });
    }
    if (finish || actions >= limit) break;
  }

  if (!decision) {
    decision = { summary: 'Reached this cycle’s action limit; will revisit next wake.' };
  }

  // The observation was shown to the model, so a successful cycle marks those
  // particles read for this agent. A failed cycle never reaches here, so its
  // unread particles stay pending for the retry.
  let readMarked = 0;
  if (modelResponded && observation.unreadIds.length) {
    readMarked = await habitat.markParticlesRead(agent.id, observation.unreadIds, agent.name);
  }

  let sleepSeconds = decision.sleepSeconds != null && Number.isFinite(Number(decision.sleepSeconds))
    ? Number(decision.sleepSeconds)
    : habitatRow.defaultSleepSeconds;
  sleepSeconds = Math.min(7 * 86400, Math.max(1, Math.round(sleepSeconds)));

  // Input that arrived after the snapshot (from someone else) was not seen
  // this cycle: wake again promptly instead of honouring a long sleep. The
  // hourly cap still applies when the next wake is claimed.
  const hasFreshInput = await habitat.hasNewParticlesSince(agent.id, observation.snapshotSeq);
  let reason = 'scheduled';
  if (hasFreshInput && sleepSeconds > 5) {
    sleepSeconds = 0;
    reason = 'new_input';
  }

  return {
    sleepSeconds,
    reason,
    summary: decision.summary || '',
    actions,
    outputsCreated,
    modelCalls,
    readMarked,
    observedAt: now,
  };
}

async function processWake(wakeRow, now) {
  const habitatRow = await habitat.getHabitat(wakeRow.habitat_id);
  const agent = await habitat.getAgent(wakeRow.agent_id);
  if (!habitatRow || !agent) {
    await db.execute({
      sql: "UPDATE habitat_wakes SET state = 'cancelled', completed_at = ?, updated_at = ? WHERE id = ? AND state = 'pending'",
      args: [now.toISOString(), now.toISOString(), wakeRow.id],
    });
    return 'cancelled';
  }
  if (agent.status === 'archived' || agent.status === 'stopped') {
    await db.execute({
      sql: "UPDATE habitat_wakes SET state = 'cancelled', completed_at = ?, updated_at = ? WHERE id = ? AND state = 'pending'",
      args: [now.toISOString(), now.toISOString(), wakeRow.id],
    });
    return 'cancelled';
  }

  const deferral = await hourlyCapDeferral(habitatRow, agent.id, now);
  if (deferral) {
    await db.execute({
      sql: "UPDATE habitat_wakes SET scheduled_at = ?, updated_at = ? WHERE id = ? AND state = 'pending'",
      args: [deferral.deferUntil.toISOString(), now.toISOString(), wakeRow.id],
    });
    await habitat.updateAgentRow(agent.id, {
      status: 'sleeping',
      currentActivity: 'Sleeping (wake limit reached)',
      nextWakeAt: deferral.deferUntil.toISOString(),
      at: now,
    });
    await habitat.recordEvent(habitatRow.id, {
      kind: 'wake_deferred',
      actorType: 'system',
      agentId: agent.id,
      message: `${agent.name}'s wake was deferred to respect the ${habitatRow.maxWakesPerHour}-per-hour limit.`,
      details: { wakeId: wakeRow.id, wakesLastHour: deferral.count, scheduledAt: deferral.deferUntil.toISOString() },
      at: now,
    });
    return 'deferred';
  }

  const claimed = await claimWake(wakeRow.id, now);
  if (!claimed) return 'skipped';
  const wake = habitat.wakeRowToWake(claimed);
  const attempts = wake.attempts;

  await db.execute({
    sql: "UPDATE habitat_wakes SET state = 'running', updated_at = ? WHERE id = ? AND state = 'leased'",
    args: [now.toISOString(), wake.id],
  });
  await habitat.updateAgentRow(agent.id, {
    status: 'running',
    currentActivity: 'Observing the habitat',
    nextWakeAt: null,
    at: now,
  });
  await db.execute({
    sql: 'UPDATE habitat_agents SET lease_owner = ?, lease_expires_at = ? WHERE id = ?',
    args: [INSTANCE_ID, new Date(now.getTime() + leaseMs()).toISOString(), agent.id],
  });
  await habitat.recordEvent(habitatRow.id, {
    kind: 'wake_started',
    actorType: 'system',
    agentId: agent.id,
    message: `${agent.name} woke (${wake.reason}).`,
    details: { wakeId: wake.id, reason: wake.reason, attempt: attempts },
    at: now,
  });

  try {
    const outcome = await executeCycle({ habitatRow, agent, wake, now });
    const completedAt = new Date();
    const stamp = completedAt.toISOString();
    const current = await habitat.getAgent(agent.id);
    if (!current || current.status === 'stopped' || current.status === 'archived') {
      await db.execute({
        sql: `UPDATE habitat_wakes
                 SET state = 'cancelled', lease_owner = NULL, lease_expires_at = NULL,
                     completed_at = ?, updated_at = ?
               WHERE id = ? AND state IN ('leased', 'running')`,
        args: [stamp, stamp, wake.id],
      });
      if (current) {
        await db.execute({
          sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
          args: [agent.id],
        });
      }
      return 'cancelled';
    }
    const completeResult = await db.execute({
      sql: `UPDATE habitat_wakes
               SET state = 'completed', lease_owner = NULL, lease_expires_at = NULL,
                   completed_at = ?, updated_at = ?
             WHERE id = ? AND state IN ('leased', 'running')`,
      args: [stamp, stamp, wake.id],
    });
    if (!completeResult.rowsAffected) return 'cancelled';

    const sleepUntil = new Date(completedAt.getTime() + outcome.sleepSeconds * 1000);
    await habitat.updateAgentRow(agent.id, {
      status: 'sleeping',
      currentActivity: outcome.summary || 'Sleeping',
      nextWakeAt: sleepUntil.toISOString(),
      at: completedAt,
    });
    await db.execute({
      sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
      args: [agent.id],
    });
    await habitat.appendAgentMemory(
      agent.id,
      `Cycle (${wake.reason}): ${outcome.summary || 'observed'} Read ${outcome.readMarked} new particle(s), took ${outcome.actions} action(s), produced ${outcome.outputsCreated} output(s); sleeping ${outcome.sleepSeconds}s.`,
      completedAt,
    );
    await habitat.createOrBringForwardWake({
      habitatId: habitatRow.id,
      agentId: agent.id,
      reason: outcome.reason,
      scheduledAt: sleepUntil,
      at: completedAt,
    });
    await habitat.recordEvent(habitatRow.id, {
      kind: 'wake_completed',
      actorType: 'system',
      agentId: agent.id,
      message: outcome.summary
        ? `${agent.name}: ${outcome.summary}`
        : `${agent.name} finished its cycle.`,
      details: {
        wakeId: wake.id,
        reason: wake.reason,
        sleepSeconds: outcome.sleepSeconds,
        nextWakeAt: sleepUntil.toISOString(),
        actions: outcome.actions,
        outputsCreated: outcome.outputsCreated,
        modelCalls: outcome.modelCalls,
        particlesRead: outcome.readMarked,
      },
      at: completedAt,
    });
    return 'completed';
  } catch (error) {
    const failedAt = new Date();
    const stamp = failedAt.toISOString();
    const message = safeErrorMessage(error);
    console.error(`Habitat wake failed for ${agent.name}:`, error && error.stack ? error.stack : error);
    const stillHabitat = await habitat.getHabitat(habitatRow.id);
    if (!stillHabitat) return 'cancelled';
    const current = await habitat.getAgent(agent.id);
    if (error.code === 'AGENT_STOPPED' || !current || current.status === 'stopped' || current.status === 'archived') {
      await db.execute({
        sql: `UPDATE habitat_wakes SET state = 'cancelled', lease_owner = NULL, lease_expires_at = NULL,
                   last_error = ?, completed_at = ?, updated_at = ?
             WHERE id = ? AND state IN ('leased', 'running')`,
        args: [message, stamp, stamp, wake.id],
      });
      if (current) {
        await db.execute({
          sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
          args: [agent.id],
        });
      }
      await habitat.recordEvent(habitatRow.id, {
        kind: 'wake_failed',
        actorType: 'system',
        agentId: agent.id,
        message: `${agent.name}'s cycle was stopped.`,
        details: { wakeId: wake.id, attempt: attempts, error: message },
        at: failedAt,
      });
      return 'cancelled';
    }

    const willRetry = attempts < maxWakeAttempts();
    if (willRetry) {
      const backoff = Math.min(300000, retryBaseMs() * (2 ** Math.max(0, attempts - 1)));
      const retryAt = new Date(failedAt.getTime() + backoff);
      const retryResult = await db.execute({
        sql: `UPDATE habitat_wakes
                 SET state = 'pending', scheduled_at = ?, lease_owner = NULL,
                     lease_expires_at = NULL, started_at = NULL, last_error = ?, updated_at = ?
               WHERE id = ? AND state IN ('leased', 'running')`,
        args: [retryAt.toISOString(), message, stamp, wake.id],
      });
      if (!retryResult.rowsAffected) return 'cancelled';
      await habitat.updateAgentRow(agent.id, {
        status: 'sleeping',
        currentActivity: 'Waiting to retry',
        lastError: message,
        nextWakeAt: retryAt.toISOString(),
        at: failedAt,
      });
      await db.execute({
        sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
        args: [agent.id],
      });
      await habitat.recordEvent(habitatRow.id, {
        kind: 'wake_failed',
        actorType: 'system',
        agentId: agent.id,
        message: `${agent.name}'s cycle failed (attempt ${attempts}): ${message} It will retry.`,
        details: { wakeId: wake.id, attempt: attempts, willRetry: true, retryAt: retryAt.toISOString(), error: message, code: error.code || null },
        at: failedAt,
      });
      return 'failed-retried';
    }

    const failResult = await db.execute({
      sql: `UPDATE habitat_wakes
               SET state = 'failed', lease_owner = NULL, lease_expires_at = NULL,
                   last_error = ?, completed_at = ?, updated_at = ?
             WHERE id = ? AND state IN ('leased', 'running')`,
      args: [message, stamp, stamp, wake.id],
    });
    if (!failResult.rowsAffected) return 'cancelled';
    await habitat.updateAgentRow(agent.id, {
      status: 'failed',
      currentActivity: 'Failed — the operator can retry this agent',
      lastError: message,
      nextWakeAt: null,
      at: failedAt,
    });
    await db.execute({
      sql: 'UPDATE habitat_agents SET lease_owner = NULL, lease_expires_at = NULL WHERE id = ?',
      args: [agent.id],
    });
    await habitat.appendAgentMemory(agent.id, `Cycle failed after ${attempts} attempt(s): ${message}`, failedAt);
    await habitat.recordEvent(habitatRow.id, {
      kind: 'agent_failed',
      actorType: 'system',
      agentId: agent.id,
      message: `${agent.name} failed after ${attempts} attempt(s): ${message} The operator can retry it.`,
      details: { wakeId: wake.id, attempts, error: message, code: error.code || null },
      at: failedAt,
    });
    return 'failed';
  }
}

async function runOnceInternal(now) {
  const summary = { processed: 0, completed: 0, failed: 0, deferred: 0, reclaimed: 0, cancelled: 0 };
  summary.reclaimed = await reclaimExpiredLeases(now);
  const due = await db.execute({
    sql: `SELECT w.* FROM habitat_wakes w JOIN habitat_agents a ON a.id = w.agent_id
           WHERE w.state = 'pending' AND w.scheduled_at <= ?
             AND a.status = 'sleeping'
           ORDER BY w.scheduled_at ASC LIMIT 20`,
    args: [now.toISOString()],
  });
  for (const row of due.rows) {
    summary.processed += 1;
    // One broken wake must not starve the rest of the batch. processWake has
    // its own lease/failure handling; this outer guard covers setup failures
    // before that block (habitat/agent lookups, claim writes).
    try {
      // Each wake gets a fresh clock reading; leases and deferrals stay honest
      // even when an earlier cycle took minutes.
      const outcome = await processWake(row, new Date());
      if (outcome === 'completed') summary.completed += 1;
      else if (outcome === 'failed' || outcome === 'failed-retried') summary.failed += 1;
      else if (outcome === 'deferred') summary.deferred += 1;
      else if (outcome === 'cancelled') summary.cancelled += 1;
    } catch (error) {
      summary.failed += 1;
      console.error('Habitat wake setup failed:', error && error.message ? error.message : error);
    }
  }
  return summary;
}

function runDueWakesOnce(now) {
  if (tickInFlight) return tickInFlight;
  const at = now ? new Date(now) : new Date();
  tickInFlight = runOnceInternal(at)
    .catch((error) => {
      console.error('Habitat scheduler tick failed:', error && error.message ? error.message : error);
      return { processed: 0, completed: 0, failed: 0, deferred: 0, reclaimed: 0, cancelled: 0, error: true };
    })
    .finally(() => { tickInFlight = null; });
  return tickInFlight;
}

function startHabitatScheduler() {
  if (process.env.HABITAT_SCHEDULER_ENABLED === 'false') return null;
  if (timer) return timer;
  timer = setInterval(() => {
    // Honour a flag changed at runtime as well as at boot.
    if (process.env.HABITAT_SCHEDULER_ENABLED === 'false') {
      stopHabitatScheduler();
      return;
    }
    runDueWakesOnce().catch(() => {});
  }, tickMs());
  if (typeof timer.unref === 'function') timer.unref();
  // Resume any work that was scheduled before a restart right away.
  runDueWakesOnce().catch(() => {});
  return timer;
}

function stopHabitatScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

// Wake the loop after a particle lands or an agent is started, instead of
// waiting for the next tick. When the scheduler is switched off this must stay
// off too: an API action should not quietly run the work the operator paused.
function notifyHabitatChanged() {
  if (process.env.HABITAT_SCHEDULER_ENABLED === 'false') return null;
  return runDueWakesOnce();
}

module.exports = {
  INSTANCE_ID,
  notifyHabitatChanged,
  reclaimExpiredLeases,
  runDueWakesOnce,
  safeErrorMessage,
  startHabitatScheduler,
  stopHabitatScheduler,
};
