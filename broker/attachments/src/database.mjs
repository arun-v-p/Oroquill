import { Fault, requireThat, uuid } from './config.mjs';

export async function transaction(pool, owner, work) {
  requireThat(uuid(owner), 401, 'AUTH_REQUIRED');
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE b7_broker');
    const {
      rows: [binding],
    } = await client.query(
      "SELECT current_user AS role, set_config('b7.verified_sub',$1,true) AS actor",
      [owner],
    );
    if (binding?.role !== 'b7_broker' || binding.actor !== owner) {
      discard = true;
      throw Error('Identity binding failed');
    }
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

const statements = {
  usage: 'select * from b7_private.usage_bytes()',
  catalog: 'select * from b7_private.catalog()',
  reserve: 'select b7_private.reserve($1,$2,$3,$4,$5,$6,$7) as value',
  status: 'select b7_private.transfer_status($1,$2) as value',
  claim: 'select b7_private.claim_writer($1) as value',
  renew: 'select b7_private.renew_writer($1,$2) as value',
  startWrite: 'select b7_private.start_write($1,$2) as value',
  settleWrite: 'select b7_private.settle_write($1,$2) as value',
  finish: 'select b7_private.finish_upload($1,$2,$3,$4,$5,$6) as value',
  change: 'select b7_private.change_file($1,$2,$3,$4) as value',
  freeze: 'select b7_private.freeze_cleanup($1,$2) as value',
  removed: 'select b7_private.confirm_removed($1) as value',
};
export function database(pool, owner) {
  async function call(name, ...params) {
    try {
      const rows = await transaction(
        pool,
        owner,
        async (client) => (await client.query(statements[name], params)).rows,
      );
      if (name === 'catalog') return rows;
      if (name === 'usage') return rows[0];
      return rows[0].value;
    } catch (e) {
      if (e.code === '42501') throw new Fault(403, 'ATTACHMENT_ACCESS_DISABLED');
      if (e.code === 'P0002') throw new Fault(404, 'ATTACHMENT_UNAVAILABLE');
      if (e.code === '55P03') throw new Fault(409, 'TRANSFER_IN_PROGRESS');
      if (e.code === 'B7001') throw new Fault(410, 'RESERVATION_EXPIRED');
      if (e.code === '23514' && e.message === 'Attachment quota exceeded')
        throw new Fault(409, 'ACCOUNT_QUOTA_EXCEEDED');
      if (e.code === '23505' || e.code === '22023')
        throw new Fault(409, name === 'reserve' ? 'GENERATION_CONFLICT' : 'REVISION_CONFLICT');
      throw new Fault(503, 'DATABASE_UNAVAILABLE');
    }
  }
  return Object.fromEntries(
    Object.keys(statements).map((name) => [name, (...args) => call(name, ...args)]),
  );
}
