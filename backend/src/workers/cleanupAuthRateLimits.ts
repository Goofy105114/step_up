import pool, { query } from '../db/pool';

async function main(): Promise<void> {
  try {
    const result = await query(
      `WITH expired AS (
         SELECT ctid
         FROM public.auth_rate_limit_buckets
         WHERE expires_at < NOW()
         ORDER BY expires_at ASC
         LIMIT 10000
       )
       DELETE FROM public.auth_rate_limit_buckets AS buckets
       USING expired
       WHERE buckets.ctid = expired.ctid`,
    );
    console.log('[auth-rate-limit-cleanup] expired buckets removed', { count: result.rowCount ?? 0 });
  } finally {
    await pool.end();
  }
}

main().catch(async error => {
  console.error('[auth-rate-limit-cleanup] failed', error instanceof Error ? error.message : 'unknown error');
  await pool.end();
  process.exitCode = 1;
});
