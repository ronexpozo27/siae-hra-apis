import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createDatabasePool } from '../dist/database.js';
import { getOrCreateMockProfile } from '../dist/mock-profiles.js';

test('Perfiles simulados en PostgreSQL', async (context) => {
  const pool = createDatabasePool();
  const keys = [];
  const newKey = () => {
    const key = randomBytes(32).toString('hex');
    keys.push(key);
    return key;
  };
  const unexpectedGeneration = () => assert.fail('El perfil existente debe reutilizarse');

  context.after(async () => {
    try {
      await pool.query('DELETE FROM siae_hra_apis.mock_profiles WHERE subject_key = ANY($1)', [keys]);
    } finally {
      await pool.end();
    }
  });

  await context.test('persiste el perfil aleatorio de la primera consulta y lo reutiliza', async () => {
    const key = newKey();
    const first = await getOrCreateMockProfile(pool, 'hc', key, () => ({
      available: true, data: { reference: randomUUID() },
    }));
    assert.equal(first.simulated, true);
    assert.equal(first.version, 1);
    assert.equal(first.available, true);
    assert.match(first.data.reference, /^[0-9a-f-]{36}$/);

    const stored = await pool.query(`
      SELECT available, payload AS data, version FROM siae_hra_apis.mock_profiles
      WHERE service = 'hc' AND subject_key = $1
    `, [key]);
    assert.deepEqual(stored.rows, [{ available: first.available, data: first.data, version: 1 }]);
    assert.deepEqual(await getOrCreateMockProfile(pool, 'hc', key, unexpectedGeneration), first);
  });

  await context.test('mantiene una ausencia y separa claves y servicios', async () => {
    const firstKey = newKey();
    const secondKey = newKey();
    const absent = await getOrCreateMockProfile(pool, 'insurance', firstKey, () => ({
      available: false,
      data: null,
    }));
    const fixture = { available: true, data: { reference: 'perfil-ficticio' } };
    assert.deepEqual(absent, { simulated: true, available: false, data: null, version: 1 });
    for (let attempt = 0; attempt < 3; attempt++) {
      assert.deepEqual(await getOrCreateMockProfile(pool, 'insurance', firstKey, unexpectedGeneration), absent);
    }

    const otherKey = await getOrCreateMockProfile(pool, 'insurance', secondKey, () => fixture);
    const otherService = await getOrCreateMockProfile(pool, 'img', firstKey, () => fixture);
    assert.deepEqual(otherKey, { simulated: true, version: 1, ...fixture });
    assert.deepEqual(otherService, otherKey);
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS count FROM siae_hra_apis.mock_profiles WHERE subject_key = ANY($1)',
      [[firstKey, secondKey]],
    );
    assert.equal(rows[0].count, 3);
  });

  await context.test('genera una vez bajo concurrencia entre dos pools', async () => {
    const otherPool = createDatabasePool();
    const key = newKey();
    let generations = 0;
    try {
      const profiles = await Promise.all(Array.from({ length: 20 }, (_, index) =>
        getOrCreateMockProfile(index % 2 === 0 ? pool : otherPool, 'lab', key, () => ({
          available: true,
          data: { generation: ++generations },
        })),
      ));
      assert.equal(generations, 1);
      for (const profile of profiles) assert.deepEqual(profile, profiles[0]);
      const { rows } = await pool.query(
        'SELECT COUNT(*)::int AS count FROM siae_hra_apis.mock_profiles WHERE service = $1 AND subject_key = $2',
        ['lab', key],
      );
      assert.equal(rows[0].count, 1);
    } finally {
      await otherPool.end();
    }
  });

  await context.test('rechaza un identificador directo ficticio', async () => {
    await assert.rejects(getOrCreateMockProfile(pool, 'hc', '00000000'), TypeError);
  });
});
