// Perfis de acesso guardados no PostgreSQL.
//
// - O Firebase cuida da autenticação (quem é o usuário) e continua definindo
//   o administrador geral pela claim "admin".
// - O perfil de negócio (CLIENTE ou EMPRESARIO) fica na tabela "usuarios",
//   gerenciada pelo admin pela API. A mudança vale na próxima requisição,
//   sem precisar sair e entrar de novo.

const PERFIS = ['CLIENTE', 'EMPRESARIO'];

async function ensureUsersTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      uid TEXT PRIMARY KEY,
      email TEXT,
      perfil TEXT NOT NULL DEFAULT 'CLIENTE'
        CHECK (perfil IN ('CLIENTE', 'EMPRESARIO')),
      admin BOOLEAN NOT NULL DEFAULT false,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

// Middleware: registra o usuário no primeiro acesso e carrega o perfil do
// banco em req.user.entrepreneur. Deve vir depois de requireAuth.
function createProfileLoader(pool) {
  return async function loadProfile(req, res, next) {
    try {
      const { uid } = req.user;
      const email = req.user.email || null;
      const admin = req.user.admin === true;
      // Compatibilidade: quem já tinha a claim antiga "entrepreneur" entra
      // como EMPRESARIO no primeiro acesso.
      const perfilInicial = req.user.entrepreneur === true ? 'EMPRESARIO' : 'CLIENTE';

      const resultado = await pool.query(
        `INSERT INTO usuarios (uid, email, perfil, admin)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (uid) DO UPDATE
           SET email = EXCLUDED.email, admin = EXCLUDED.admin
           WHERE usuarios.email IS DISTINCT FROM EXCLUDED.email
              OR usuarios.admin IS DISTINCT FROM EXCLUDED.admin
         RETURNING perfil`,
        [uid, email, perfilInicial, admin]
      );
      let perfil = resultado.rows[0]?.perfil;
      if (!perfil) {
        const existente = await pool.query(
          'SELECT perfil FROM usuarios WHERE uid = $1',
          [uid]
        );
        perfil = existente.rows[0].perfil;
      }

      req.user.perfil = perfil;
      req.user.entrepreneur = perfil === 'EMPRESARIO';
      next();
    } catch (erro) {
      next(erro);
    }
  };
}

module.exports = { PERFIS, ensureUsersTable, createProfileLoader };
