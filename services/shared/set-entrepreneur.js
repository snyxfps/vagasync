const {
  initializeFirebaseAuth,
  setEntrepreneurClaim
} = require('./auth');

async function main() {
  const uid = process.argv[2];
  const operation = process.argv[3] || 'grant';
  if (!uid || !['grant', 'revoke'].includes(operation)) {
    throw new Error(
      'Uso: node set-entrepreneur.js <firebase-uid> [grant|revoke]'
    );
  }

  await initializeFirebaseAuth();
  await setEntrepreneurClaim(uid, operation === 'grant');
  console.log(
    `Perfil de empresário ${operation === 'grant' ? 'aprovado' : 'removido'} para ${uid}`
  );
}

main().catch(erro => {
  console.error('Não foi possível alterar o perfil de empresário:', erro);
  process.exitCode = 1;
});
