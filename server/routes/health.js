const fs = require('fs');
const path = require('path');
const express = require('express');
const { getCloudStatus, STATUS } = require('../services/healthStatus');

const ROOT_DIR = path.join(__dirname, '..', '..');

// Initium Local's runtime (WebLLM + WASM) is served from node_modules so
// in-browser inference has no external dependency; a broken install simply
// takes the local runtime's file serving down, not the server. The directory
// can be overridden for tests via WEB_LLM_LIB_DIR; production keeps the
// default path.
function localRuntimeAvailable() {
  const libDir = process.env.WEB_LLM_LIB_DIR || path.join(ROOT_DIR, 'node_modules', '@mlc-ai', 'web-llm', 'lib');
  try {
    return fs.existsSync(libDir);
  } catch {
    return false;
  }
}

const router = express.Router();

router.get('/', async (req, res) => {
  // This endpoint is public: it carries booleans and fixed user-safe
  // phrases only. Detection detail (why something failed, which variable is
  // missing) stays server-side, in startup and per-request logs.
  let status;
  try {
    status = await getCloudStatus();
  } catch (error) {
    // getCloudStatus is fail-safe by construction; this is tape over the
    // unexpected so the endpoint can never fail to answer.
    console.error('Health status checks failed:', error instanceof Error ? error.name : 'unknown error');
    status = {
      checkedAt: new Date().toISOString(),
      overall: 'degraded',
      components: [
        { id: 'database', label: 'Database', critical: true, status: STATUS.DEGRADED, message: 'The status could not be verified right now.' },
        { id: 'model', label: 'Cloud model provider', critical: false, status: STATUS.DEGRADED, message: 'The status could not be verified right now.' },
      ],
    };
  }

  res.json({
    ok: true,
    features: {
      // Derived from the checked state, not from configuration alone: a
      // configured-but-unreachable provider is not reported as operational.
      cloudChat: status.components.some((component) => component.id === 'model' && component.status === STATUS.OPERATIONAL),
      localRuntime: localRuntimeAvailable(),
    },
    status,
  });
});

module.exports = router;
