const {
  applicationDefault,
  cert,
  getApps,
  initializeApp
} = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

let firebaseAuth;

async function initializeFirebaseAuth() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw new Error('A variável FIREBASE_PROJECT_ID é obrigatória');
  }

  const existingApp = getApps().find(app => app.name === 'vagasync');
  if (existingApp) {
    firebaseAuth = getAuth(existingApp);
    return;
  }

  let credential;
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    let serviceAccount;
    try {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    } catch (erro) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT deve conter JSON válido', {
        cause: erro
      });
    }
    credential = cert(serviceAccount);
  } else {
    credential = applicationDefault();
  }

  const app = initializeApp(
    { credential, projectId },
    'vagasync'
  );
  firebaseAuth = getAuth(app);
}

async function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({
      mensagem: 'Token JWT Bearer obrigatório'
    });
  }

  try {
    req.user = await firebaseAuth.verifyIdToken(match[1], true);
    next();
  } catch (erro) {
    const invalidTokenCodes = new Set([
      'auth/argument-error',
      'auth/id-token-expired',
      'auth/id-token-revoked',
      'auth/invalid-id-token',
      'auth/tenant-id-mismatch',
      'auth/user-disabled',
      'auth/user-not-found'
    ]);
    if (invalidTokenCodes.has(erro.code)) {
      return res.status(401).json({ mensagem: 'Token JWT inválido ou expirado' });
    }
    next(erro);
  }
}

module.exports = { initializeFirebaseAuth, requireAuth };
