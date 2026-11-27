import pg from 'pg';

// Pool de conexões com o PostgreSQL (Supabase). Reaproveita conexões abertas
// em vez de abrir uma nova a cada requisição.
export function createDb(connectionString = process.env.DATABASE_URL) {
  const pool = new pg.Pool({
    connectionString,
    // O Supabase exige SSL. Use DATABASE_SSL=false só para um Postgres local sem SSL.
    ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
    max: 5,
  });

  // Sem este listener, um erro numa conexão ociosa derrubaria o processo.
  pool.on('error', (err) => console.error('Erro inesperado no pool do banco:', err.message));

  return pool;
}
