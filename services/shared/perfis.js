// Perfis de acesso guardados no PostgreSQL.
//
// - O Firebase cuida da autenticação (quem é o usuário) e define o
//   administrador geral pela claim "admin".
// - O perfil de negócio fica na tabela "usuarios":
//     SEM_PERFIL  conta criada, ainda sem acesso a nenhum estacionamento;
//     EMPRESARIO  proprietário: o admin define, gerencia os próprios locais;
//     OPERADOR    criado pelo proprietário, registra entradas e saídas.
//   A mudança vale na próxima requisição, sem precisar sair e entrar de novo.

const PERFIS = ['SEM_PERFIL', 'EMPRESARIO', 'OPERADOR'];

async function ensureUsersTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usuarios (
      uid TEXT PRIMARY KEY,
      email TEXT,
      perfil TEXT NOT NULL DEFAULT 'SEM_PERFIL',
      admin BOOLEAN NOT NULL DEFAULT false,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query('ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS nome TEXT');
  // Migração do modelo anterior (perfil CLIENTE) para o atual.
  await pool.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'usuarios_perfil_check'
          AND pg_get_constraintdef(oid) LIKE '%OPERADOR%'
      ) THEN
        ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_perfil_check;
        UPDATE usuarios SET perfil = 'SEM_PERFIL' WHERE perfil NOT IN ('EMPRESARIO', 'OPERADOR');
        ALTER TABLE usuarios ALTER COLUMN perfil SET DEFAULT 'SEM_PERFIL';
        ALTER TABLE usuarios ADD CONSTRAINT usuarios_perfil_check
          CHECK (perfil IN ('SEM_PERFIL', 'EMPRESARIO', 'OPERADOR'));
      END IF;
    END
    $$
  `);
}

// Middleware: registra o usuário no primeiro acesso e carrega o perfil do
// banco em req.user. Deve vir depois de requireAuth.
function createProfileLoader(pool) {
  return async function loadProfile(req, res, next) {
    try {
      const { uid } = req.user;
      const email = req.user.email || null;
      const admin = req.user.admin === true;
      // Compatibilidade: quem tinha a claim antiga "entrepreneur" entra
      // como EMPRESARIO no primeiro acesso.
      const perfilInicial = req.user.entrepreneur === true ? 'EMPRESARIO' : 'SEM_PERFIL';

      const resultado = await pool.query(
        `INSERT INTO usuarios (uid, email, perfil, admin)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (uid) DO UPDATE
           SET email = EXCLUDED.email, admin = EXCLUDED.admin
           WHERE usuarios.email IS DISTINCT FROM EXCLUDED.email
              OR usuarios.admin IS DISTINCT FROM EXCLUDED.admin
         RETURNING perfil, nome`,
        [uid, email, perfilInicial, admin]
      );
      let linha = resultado.rows[0];
      if (!linha) {
        const existente = await pool.query(
          'SELECT perfil, nome FROM usuarios WHERE uid = $1',
          [uid]
        );
        linha = existente.rows[0];
      }

      req.user.perfil = linha.perfil;
      req.user.nome = linha.nome;
      req.user.entrepreneur = linha.perfil === 'EMPRESARIO';
      req.user.operador = linha.perfil === 'OPERADOR';
      next();
    } catch (erro) {
      next(erro);
    }
  };
}

module.exports = { PERFIS, ensureUsersTable, createProfileLoader };
