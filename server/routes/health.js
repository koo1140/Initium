const express = require('express');
const { getCloudStatus, STATUS } = require('../services/healthStatus');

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
    },
    status,
  });
});

module.exports = router;
