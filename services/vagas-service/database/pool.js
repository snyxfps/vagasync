const { Pool } = require('pg');

// Uma instância por processo, compartilhada pelos repositories e transações.
module.exports = new Pool({ connectionString: process.env.DATABASE_URL });
