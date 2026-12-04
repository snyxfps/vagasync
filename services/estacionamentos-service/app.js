const express = require('express');
const cors = require('cors');
const pool = require('./database/pool');
const { requireAuth } = require('../shared/auth');
const { createProfileLoader } = require('../shared/perfis');
const { limitByIp, limitByUser, limitWrites } = require('../shared/rate-limit');
const app = express();

app.use(cors());
require('./docs/swagger')(app);
app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.use(limitByIp);
app.use(requireAuth);
app.use(createProfileLoader(pool));
app.use(limitByUser);
app.use(limitWrites);
app.use(express.json());
app.use(require('./routes/estacionamentos.routes'));

app.use((erro, req, res, next) => {
  if (erro.type === 'entity.parse.failed') {
    return res.status(400).json({ mensagem: 'JSON inválido' });
  }
  if (erro.type === 'entity.too.large') {
    return res.status(413).json({ mensagem: 'Corpo da requisição muito grande' });
  }
  console.error('Erro no serviço de estacionamentos:', erro);
  res.status(500).json({ mensagem: 'Erro interno do servidor' });
});

module.exports = app;
