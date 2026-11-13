function createRateLimiter({
  limit,
  windowMs,
  keyGenerator,
  mensagem
}) {
  const requestsByKey = new Map();
  let nextCleanup = 0;

  return function rateLimit(req, res, next) {
    const now = Date.now();
    if (now >= nextCleanup) {
      for (const [key, state] of requestsByKey) {
        if (state.resetAt <= now) requestsByKey.delete(key);
      }
      nextCleanup = now + windowMs;
    }

    const key = keyGenerator(req);
    let state = requestsByKey.get(key);
    if (!state || state.resetAt <= now) {
      state = { count: 0, resetAt: now + windowMs };
      requestsByKey.set(key, state);
    }

    state.count += 1;
    const remaining = Math.max(0, limit - state.count);
    const resetSeconds = Math.ceil((state.resetAt - now) / 1000);
    res.set({
      'RateLimit-Limit': String(limit),
      'RateLimit-Remaining': String(remaining),
      'RateLimit-Reset': String(resetSeconds)
    });

    if (state.count > limit) {
      res.set('Retry-After', String(resetSeconds));
      return res.status(429).json({ mensagem });
    }

    next();
  };
}

const limitByIp = createRateLimiter({
  limit: 60,
  windowMs: 60_000,
  keyGenerator: req => req.ip,
  mensagem: 'Limite de 60 requisições por minuto por IP excedido'
});

const limitByUser = createRateLimiter({
  limit: 120,
  windowMs: 60_000,
  keyGenerator: req => req.user.uid,
  mensagem: 'Limite de 120 requisições por minuto por usuário excedido'
});

const limitWritesByUser = createRateLimiter({
  limit: 30,
  windowMs: 60_000,
  keyGenerator: req => req.user.uid,
  mensagem: 'Limite de 30 alterações por minuto por usuário excedido'
});

function limitWrites(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return next();
  }
  limitWritesByUser(req, res, next);
}

module.exports = {
  createRateLimiter,
  limitByIp,
  limitByUser,
  limitWrites
};
