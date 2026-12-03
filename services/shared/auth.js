const {
  applicationDefault,
  cert,
  getApps,
  initializeApp
} = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');

let firebaseAuth;
// A checagem de revogação consulta a API do Firebase e exige credencial de
// conta de serviço; sem ela, valida apenas assinatura, expiração e projeto.
let checkRevoked = false;

async function initializeFirebaseAuth() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw new Error('A variável FIREBASE_PROJECT_ID é obrigatória');
  }

  checkRevoked = Boolean(
    process.env.FIREBASE_SERVICE_ACCOUNT ||
      process.env.GOOGLE_APPLICATION_CREDENTIALS
  );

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
    req.user = await firebaseAuth.verifyIdToken(match[1], checkRevoked);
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

// Valida um ID token recebido no corpo da requisição (ex.: a conta de um
// operador recém-criada no navegador). Retorna os dados do token ou null.
async function verificarToken(token) {
  if (typeof token !== 'string' || !token) return null;
  try {
    return await firebaseAuth.verifyIdToken(token, checkRevoked);
  } catch {
    return null;
  }
}

function requireAdmin(req, res, next) {
  if (!req.user?.admin) {
    return res.status(403).json({
      mensagem: 'Acesso restrito a administradores'
    });
  }
  next();
}

// req.user.entrepreneur vem da tabela "usuarios" (ver perfis.js).
function requireParkingManager(req, res, next) {
  if (!req.user?.admin && !req.user?.entrepreneur) {
    return res.status(403).json({
      mensagem: 'Acesso restrito a administradores e empresários aprovados'
    });
  }
  next();
}

// O perfil de empresário agora é gerenciado pelo admin na API (tabela
// "usuarios"); apenas o administrador geral continua como claim do Firebase.
async function setAdminClaim(uid, isAdmin) {
  if (!firebaseAuth) {
    throw new Error('Firebase Auth não foi inicializado');
  }
  const user = await firebaseAuth.getUser(uid);
  const customClaims = { ...user.customClaims };

  if (isAdmin) {
    customClaims.admin = true;
  } else {
    delete customClaims.admin;
  }

  await firebaseAuth.setCustomUserClaims(uid, customClaims);
}

module.exports = {
  initializeFirebaseAuth,
  requireAuth,
  requireAdmin,
  requireParkingManager,
  setAdminClaim,
  verificarToken
};
