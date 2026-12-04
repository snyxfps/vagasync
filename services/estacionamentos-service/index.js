const app = require('./app');
const pool = require('./database/pool');
const { initDatabase } = require('./database/schema');
const { initializeFirebaseAuth } = require('../shared/auth');
const PORT = process.env.PORT || 3001;

async function start() {
  await initializeFirebaseAuth();
  await initDatabase();
  app.listen(PORT, () => {
    console.log(`Estacionamentos Service rodando na porta ${PORT}`);
  });
}

// Só sobe o servidor quando executado diretamente (node index.js);
// ao ser importado pelos testes, apenas expõe o app e o banco.
if (require.main === module) {
  start().catch(erro => {
    console.error('Não foi possível iniciar o serviço de estacionamentos:', erro);
    process.exitCode = 1;
  });
}

module.exports = { app, pool, initDatabase };
