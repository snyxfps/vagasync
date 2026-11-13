const {
  initializeFirebaseAuth,
  setAdminClaim
} = require('./auth');

async function main() {
  const uid = process.argv[2];
  const operation = process.argv[3] || 'grant';
  if (!uid || !['grant', 'revoke'].includes(operation)) {
    throw new Error(
      'Uso: node set-admin.js <firebase-uid> [grant|revoke]'
    );
  }

  await initializeFirebaseAuth();
  await setAdminClaim(uid, operation === 'grant');
  console.log(
    `Permissão de administrador ${operation === 'grant' ? 'concedida' : 'removida'} para ${uid}`
  );
}

main().catch(erro => {
  console.error('Não foi possível alterar a permissão de administrador:', erro);
  process.exitCode = 1;
});
