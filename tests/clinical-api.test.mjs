import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createDatabasePool } from '../dist/database.js';

const token = randomBytes(32).toString('hex');
const runFile = promisify(execFile);
const hc = { attentions: [{ date: '2025-05-12', type: 'Control simulado' }] };
const insurance = { insurer: 'SIS' };

async function startServer(env = {}) {
  const processEnv = { ...process.env, HOST: '127.0.0.1', PORT: '0', MOCK_INTERNAL_TOKEN: token, ...env };
  const child = spawn(process.execPath, ['dist/server.js'], { env: processEnv, stdio: ['ignore', 'pipe', 'inherit'] });
  const exited = once(child, 'exit');
  const stop = async () => {
    child.kill();
    await exited;
  };
  try {
    const [output] = await Promise.race([
      once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) }),
      exited.then(([code]) => { throw new Error('Express terminó con código ' + code); }),
    ]);
    const port = output.toString().match(/127\.0\.0\.1:(\d+)/)?.[1];
    assert.ok(port, 'Express debe anunciar su puerto local');

    return {
      stop,
      origin: 'http://127.0.0.1:' + port,
      async request(method, path, status, body, authorization = token, additionalHeaders = {}) {
        const headers = { 'Content-Type': 'application/json', ...additionalHeaders };
        if (authorization) headers.Authorization = 'Bearer ' + authorization;
        const response = await fetch(`http://127.0.0.1:${port}${path}`, {
          method, headers, body: typeof body === 'string' ? body : JSON.stringify(body),
          signal: AbortSignal.timeout(7000),
        });
        const expected = Array.isArray(status) ? status : [status];
        assert.ok(expected.includes(response.status), `${method} ${path}: HTTP ${response.status}, esperado ${expected.join(' o ')}`);
        assert.equal(response.headers.get('x-powered-by'), null);
        assert.equal(response.headers.get('authorization'), null);
        const result = await response.json();
        assert.ok(!JSON.stringify(result).includes(token), 'La respuesta no debe contener el token del servicio');
        return result;
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

test('API-T003: historial clínico y seguros', { timeout: 60_000 }, async (context) => {
  const pool = createDatabasePool();
  const keys = [];
  const newKey = () => {
    const key = randomBytes(32).toString('hex');
    keys.push(key);
    return key;
  };

  let api;
  context.after(async () => {
    try {
      await api?.stop();
      await pool.query('DELETE FROM siae_hra_apis.mock_profiles WHERE subject_key = ANY($1)', [keys]);
    } finally {
      await pool.end();
    }
  });

  api = await startServer();
  const query = (service, subjectKey) => api.request('POST', `/mock/v1/${service}/query`, 200, { subjectKey });
  const resource = service => `/mock/v1/${service}/records`;

  await context.test('salud pública, autenticación y validación', async () => {
    assert.deepEqual(await api.request('GET', '/healthz', 200, undefined, null), { status: 'ok' });
    for (const service of ['hc', 'insurance']) {
      const path = `/mock/v1/${service}/query`;
      for (const [status, bearer] of [[401, null], [403, 'token-ficticio-invalido']]) {
        const result = await api.request('POST', path, status, { subjectKey: newKey() }, bearer);
        assert.equal(result.simulated, true);
        assert.equal('available' in result, false);
        await api.request('GET', resource(service), status, undefined, bearer);
      }
      await api.request('POST', path, 400, { subjectKey: '00000001' });
      await api.request('POST', path, 400, { subjectKey: newKey(), dni: '00000001' });
      await api.request('GET', resource(service) + '/identificador-ficticio', 400);
      await api.request('POST', resource(service), 400, { subjectKey: newKey(), available: true, data: { name: 'ficticio' } });
    }
  });

  await context.test('catálogo de 100 plantillas y seed idempotente; asignación concurrente y durable', async () => {
    const catalog = async () => (await pool.query(
      'SELECT code, payload FROM siae_hra_apis.clinical_history_templates ORDER BY code',
    )).rows;
    const original = await catalog();
    assert.deepEqual(original.map(row => row.code), Array.from({ length: 100 }, (_, i) => 'HC-SIM-' + String(i + 1).padStart(3, '0')));
    await pool.query(await readFile(new URL('../database/migrations/006_clinical_history_templates.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await catalog(), original);
    const templates = new Map(original.map(row => [row.code, row.payload]));
    const subjectKey = newKey();
    const [first, ...same] = await Promise.all(Array.from({ length: 8 }, () => query('hc', subjectKey)));
    assert.equal(first.available, true);
    assert.equal(first.version, 1);
    assert.deepEqual(first.data, templates.get(first.data.summary.code));
    for (const profile of same) assert.deepEqual(profile, first);
    const count = await pool.query("SELECT count(*)::int AS n FROM siae_hra_apis.mock_profiles WHERE service = 'hc' AND subject_key = $1", [subjectKey]);
    assert.equal(count.rows[0].n, 1);
    const distinct = new Set();
    for (let i = 0; i < 12; i++) {
      const profile = await query('hc', newKey());
      assert.equal(profile.available, true);
      assert.deepEqual(profile.data, templates.get(profile.data.summary.code));
      distinct.add(profile.data.summary.code);
    }
    assert.ok(distinct.size > 1);
    await api.stop();
    api = await startServer();
    assert.deepEqual(await query('hc', subjectKey), first);
    const { records } = await api.request('GET', resource('hc'), 200);
    const record = records.find(row => row.subjectKey === subjectKey);
    const edited = await api.request('PATCH', resource('hc') + '/' + record.id, 200, { available: true, data: hc });
    assert.deepEqual(edited.data, { ...hc, summary: first.data.summary });
    assert.deepEqual(await catalog(), original);
  });

  await context.test('recupera solo ausencias automáticas y conserva altas y bajas manuales', async () => {
    const automatic = newKey();
    const unknown = newKey();
    await pool.query(`
      INSERT INTO siae_hra_apis.mock_profiles (service, subject_key, available, origin)
      VALUES ('hc', $1, false, 'automatic'), ('hc', $2, false, 'unknown')
    `, [automatic, unknown]);
    const manual = newKey();
    const deleted = newKey();
    const edited = newKey();
    await api.request('POST', resource('hc'), 201, { subjectKey: manual, available: false });
    const record = await api.request('POST', resource('hc'), 201, { subjectKey: deleted, available: true, data: hc });
    await api.request('DELETE', resource('hc') + '/' + record.id, 200);
    const existing = await api.request('POST', resource('hc'), 201, { subjectKey: edited, available: true, data: hc });
    await api.request('PATCH', resource('hc') + '/' + existing.id, 200, { available: false });

    const [result, ...parallel] = await Promise.all(Array.from({ length: 8 }, () => query('hc', automatic)));
    assert.ok(result.available);
    assert.match(result.data.summary.code, /^HC-SIM-\d{3}$/);
    assert.equal(result.version, 2);
    assert.deepEqual(Object.keys(result).sort(), ['available', 'data', 'simulated', 'version']);
    for (const response of parallel) assert.deepEqual(response, result);
    for (const [key, version] of [[unknown, 1], [manual, 1], [deleted, 2], [edited, 2]]) {
      assert.deepEqual(await query('hc', key), { simulated: true, available: false, data: null, version });
    }
    await api.stop();
    api = await startServer();
    assert.deepEqual(await query('hc', automatic), result);
  });

  await context.test('catálogo idempotente, asignación ponderada persistente y cambios manuales', async () => {
    const legacy = newKey();
    const preserved = newKey();
    await api.request('POST', resource('insurance'), 201, { subjectKey: legacy, available: true, data: { insurer: 'SIS' } });
    await api.request('POST', resource('insurance'), 201, { subjectKey: preserved, available: true, data: { insurer: 'Sanitas' } });
    const seed = await readFile(new URL('../database/migrations/014_insurance_catalog.sql', import.meta.url), 'utf8');
    const catalog = await api.request('GET', '/mock/v1/insurance/catalog', 200);
    assert.equal(catalog.plans.length, 10);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM siae_hra_apis.insurance_catalog')).rows[0].n, 11);
    const { rows } = await pool.query('SELECT weight FROM siae_hra_apis.insurance_catalog ORDER BY code');
    assert.deepEqual(rows.map(row => row.weight), [35,20,15,3,4,4,3,2,2,2,10]);
    await pool.query(seed);
    await pool.query(seed);
    assert.deepEqual(await api.request('GET', '/mock/v1/insurance/catalog', 200), catalog);
    assert.deepEqual((await query('insurance', legacy)).data, { insurer: 'SIS' });
    assert.equal((await query('insurance', preserved)).data.plan.code, 'SEG-009');
    const key = newKey();
    const [first, ...parallel] = await Promise.all(Array.from({ length: 8 }, () => query('insurance', key)));
    for (const repeated of parallel) assert.deepEqual(repeated, first);
    const observed = new Set();
    for (let i = 0; i < 160 && !(observed.size > 2 && observed.has('uninsured')); i++) {
      const profile = await query('insurance', newKey());
      assert.equal(profile.available, true);
      if (profile.data.uninsured) observed.add('uninsured');
      else {
        assert.ok(catalog.plans.some(plan => plan.code === profile.data.plan.code));
        observed.add(profile.data.plan.code);
      }
    }
    assert.ok(observed.has('uninsured') && observed.size > 2);
    const target = newKey();
    const record = await api.request('POST', resource('insurance'), 201, { subjectKey: target, available: true, data: { code: 'SEG-001' } });
    assert.equal((await query('insurance', target)).data.plan.code, 'SEG-001');
    await api.request('PATCH', resource('insurance') + '/' + record.id, 200, { available: true, data: { code: 'SEG-011' } });
    assert.deepEqual((await query('insurance', target)).data, { insurer: 'Sin seguro', uninsured: true });
    await api.request('PATCH', resource('insurance') + '/' + record.id, 400, { available: true, data: { code: 'SEG-012' } });
    await api.stop();
    api = await startServer();
    assert.deepEqual(await query('insurance', key), first);
    assert.deepEqual((await query('insurance', target)).data, { insurer: 'Sin seguro', uninsured: true });
  });

  await context.test('CRUD, independencia y ausencia persistente al eliminar', async () => {
    const key = newKey();
    const otherKey = newKey();
    const created = await api.request('POST', resource('hc'), 201, { subjectKey: key, available: true, data: hc });
    await api.request('POST', resource('hc'), 409, { subjectKey: key, available: true, data: hc });
    const absent = await api.request('POST', resource('hc'), 201, { subjectKey: otherKey, available: false });
    const coverage = await api.request('POST', resource('insurance'), 201, {
      subjectKey: key, available: true, data: insurance,
    });
    const coveragePath = resource('insurance') + '/' + coverage.id;
    const alternate = await api.request('PATCH', coveragePath, 200, { available: true, data: { insurer: 'Sanitas' } });
    assert.equal(alternate.version, coverage.version + 1);
    assert.equal((await query('insurance', key)).data.insurer, 'Sanitas');
    const path = resource('hc') + '/' + created.id;
    assert.deepEqual(await api.request('GET', path, 200), created);
    await api.request('GET', resource('insurance') + '/' + created.id, 404);
    assert.ok((await api.request('GET', resource('hc'), 200)).records.some(record => record.id === created.id));
    const updated = await api.request('PATCH', path, 200, { available: false });
    assert.equal(updated.version, created.version + 1);
    assert.equal((await query('hc', key)).available, false);
    const deleted = await api.request('DELETE', path, 200);
    assert.equal(deleted.version, updated.version + 1);
    await api.request('GET', path, 404);
    await api.request('DELETE', path, 404);
    assert.ok(!(await api.request('GET', resource('hc'), 200)).records.some(record => record.id === created.id));
    assert.deepEqual(await query('hc', key), { simulated: true, available: false, data: null, version: deleted.version });

    const availableHcKey = newKey();
    await api.request('POST', resource('hc'), 201, { subjectKey: availableHcKey, available: true, data: hc });
    await api.request('POST', resource('insurance'), 201, { subjectKey: otherKey, available: false });
    const availableHc = await query('hc', availableHcKey);
    const absentCoverage = await query('insurance', otherKey);

    await api.stop();
    api = await startServer();
    assert.deepEqual(await api.request('GET', '/healthz', 200, undefined, null), { status: 'ok' });
    assert.deepEqual(await query('hc', key), { simulated: true, available: false, data: null, version: deleted.version });
    assert.deepEqual(await query('hc', otherKey), { simulated: true, available: false, data: null, version: absent.version });
    assert.deepEqual(await query('hc', availableHcKey), availableHc);
    assert.deepEqual(await query('insurance', otherKey), absentCoverage);
    assert.deepEqual(await query('insurance', key), {
      simulated: true, available: true, data: { insurer: 'Sanitas' }, version: alternate.version,
    });
    const restored = await api.request('POST', resource('hc'), 201, { subjectKey: key, available: true, data: hc });
    assert.equal(restored.id, created.id);
    assert.equal(restored.version, deleted.version + 1);
    const removedCoverage = await api.request('DELETE', coveragePath, 200);
    assert.deepEqual(await query('insurance', key), { simulated: true, available: false, data: null, version: removedCoverage.version });
  });

  await context.test('un fallo de PostgreSQL devuelve 503 y no una ausencia', async () => {
    const unavailable = await startServer({ DATABASE_URL: 'postgresql://ficticio@127.0.0.1:1/ficticio' });
    try {
      const result = await unavailable.request('POST', '/mock/v1/hc/query', 503, { subjectKey: newKey() });
      assert.deepEqual(Object.keys(result).sort(), ['error', 'simulated']);
    } finally {
      await unavailable.stop();
    }
  });
});

test('API-T004: laboratorio, imágenes y recepción de órdenes', { timeout: 60_000 }, async (context) => {
  const pool = createDatabasePool();
  const keys = [];
  const newKey = () => {
    const key = randomBytes(32).toString('hex');
    keys.push(key);
    return key;
  };
  const payloads = {
    lab: { results: [{ date: '2025-05-12', exam: 'Hemograma simulado', result: 'Resultado ficticio A', status: 'disponible' }] },
    img: { reports: [{ date: '2025-05-12', study: 'Radiografía simulada', report: 'Informe ficticio A' }] },
  };
  let api;
  context.after(async () => {
    try {
      await api?.stop();
      await pool.query('DELETE FROM siae_hra_apis.orders WHERE subject_key = ANY($1)', [keys]);
      await pool.query('DELETE FROM siae_hra_apis.mock_profiles WHERE subject_key = ANY($1)', [keys]);
    } finally {
      await pool.end();
    }
  });

  api = await startServer();
  const query = async (service, subjectKey, status = 200, auth) => {
    const response = await api.request('POST', '/mock/v1/' + service + '/query', status,
      service === 'img' ? { subjectKey, modalities: ['rx'] } : { subjectKey }, auth);
    if (service !== 'img' || status !== 200) return response;
    const { modality, ...profile } = response.results[0];
    assert.equal(modality, 'rx');
    return profile;
  };
  const images = (subjectKey, modalities, status = 200) => api.request('POST', '/mock/v1/img/query', status, { subjectKey, modalities });
  const order = (body, key, status, auth) =>
    api.request('POST', '/mock/v1/orders', status, body, auth, key ? { 'Idempotency-Key': key } : {});
  const snapshots = [];

  await context.test('catálogo LAB, seed idempotente y recuperación concurrente', async () => {
    const catalog = async () => (await pool.query('SELECT code, payload FROM siae_hra_apis.lab_result_templates ORDER BY code')).rows;
    const templates = await catalog();
    assert.deepEqual(templates.map(row => row.code), Array.from({ length: 100 }, (_, i) => 'LAB-SIM-' + String(i + 1).padStart(3, '0')));
    await pool.query(await readFile(new URL('../database/migrations/008_lab_result_templates.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await catalog(), templates);
    for (const { code, payload } of templates) {
      assert.equal(payload.panel.code, code);
      assert.deepEqual(payload.panel.groups.map(group => [group.name, group.rows.length]),
        [['Hematología', 4], ['Bioquímica', 3], ['Perfil lipídico', 4], ['Coagulación', 2], ['Examen de orina', 5]]);
    }
    assert.ok(new Set(templates.map(row => row.payload.panel.groups[0].rows[0].result)).size > 1);
    const automatic = newKey();
    const unknown = newKey();
    await pool.query("INSERT INTO siae_hra_apis.mock_profiles (service, subject_key, available, origin) VALUES ('lab', $1, false, 'automatic'), ('lab', $2, false, 'unknown')", [automatic, unknown]);
    const [result, ...parallel] = await Promise.all(Array.from({ length: 8 }, () => query('lab', automatic)));
    assert.equal(result.version, 2);
    assert.ok(result.available);
    for (const response of parallel) assert.deepEqual(response, result);
    assert.deepEqual(await query('lab', unknown), { simulated: true, available: false, data: null, version: 1 });
    snapshots.push({ service: 'lab', key: automatic, result });
    const distinct = new Set();
    for (let i = 0; i < 12; i++) {
      const key = newKey();
      const profile = await query('lab', key);
      assert.equal(profile.version, 1);
      assert.equal(profile.available, true);
      const code = profile.data.panel.code;
      assert.deepEqual(profile.data, templates.find(row => row.code === code).payload);
      assert.deepEqual(await query('lab', key), profile);
      distinct.add(code);
    }
    assert.ok(distinct.size > 1);
    const editableKey = newKey();
    const original = await query('lab', editableKey);
    const records = await api.request('GET', '/mock/v1/lab/records', 200);
    const record = records.records.find(row => row.subjectKey === editableKey);
    const edited = await api.request('PATCH', '/mock/v1/lab/records/' + record.id, 200, { available: true, data: payloads.lab });
    assert.deepEqual(edited.data, { ...payloads.lab, panel: original.data.panel });
    assert.deepEqual(await catalog(), templates);
  });

  await context.test('migra el resultado antiguo automático sin tocar otros orígenes', async () => {
    const automatic = newKey();
    const manual = newKey();
    const unknown = newKey();
    const tombstone = newKey();
    const panelKey = newKey();
    const modern = await query('lab', panelKey);
    for (const [key, origin] of [[automatic, 'automatic'], [manual, 'manual'], [unknown, 'unknown']]) {
      await pool.query("INSERT INTO siae_hra_apis.mock_profiles (service, subject_key, available, payload, origin) VALUES ('lab', $1, true, $2, $3)", [key, payloads.lab, origin]);
    }
    await pool.query("INSERT INTO siae_hra_apis.mock_profiles (service, subject_key, available, origin, deleted_at, version) VALUES ('lab', $1, false, 'manual', now(), 2)", [tombstone]);
    const migration = await readFile(new URL('../database/migrations/009_upgrade_legacy_lab_results.sql', import.meta.url), 'utf8');
    await pool.query(migration);
    const upgraded = await query('lab', automatic);
    assert.equal(upgraded.version, 2);
    assert.equal(upgraded.data.panel.groups[0].name, 'Hematología');
    assert.equal(upgraded.data.panel.groups.flatMap(group => group.rows).length, 18);
    await pool.query(migration);
    assert.deepEqual(await query('lab', automatic), upgraded);
    assert.deepEqual(await query('lab', panelKey), modern);
    for (const key of [manual, unknown]) {
      assert.deepEqual(await query('lab', key), { simulated: true, available: true, data: payloads.lab, version: 1 });
    }
    assert.deepEqual(await query('lab', tombstone), { simulated: true, available: false, data: null, version: 2 });
    snapshots.push({ service: 'lab', key: automatic, result: upgraded });
  });

  await context.test('100 referencias de cuatro modalidades, asignación concurrente y archivos privados', async () => {
    const catalog = async () => (await pool.query('SELECT code, payload FROM siae_hra_apis.image_study_templates ORDER BY code')).rows;
    const before = await catalog();
    assert.equal(before.length, 100);
    await pool.query(await readFile(new URL('../database/migrations/010_image_study_templates.sql', import.meta.url), 'utf8'));
    await pool.query(await readFile(new URL('../database/migrations/012_mri_study_templates.sql', import.meta.url), 'utf8'));
    assert.deepEqual(await catalog(), before);
    assert.equal(new Set(before.map(row => row.payload.image.asset)).size, 100);
    assert.deepEqual(before.filter(row => row.code.startsWith('RM-SIM-')).map(row => row.code),
      Array.from({ length: 25 }, (_, i) => 'RM-SIM-' + String(i + 1).padStart(3, '0')));
    const manifest = JSON.parse(await readFile(new URL('../data/images/manifest.json', import.meta.url), 'utf8'));
    assert.equal(manifest.length, 100);
    const files = (await readdir(new URL('../data/images/', import.meta.url))).filter(name => name.endsWith('.png')).sort();
    assert.deepEqual(files, manifest.map(asset => asset.file).sort());
    for (const dataset of ['organamnist', 'breastmnist', 'pneumoniamnist', 'figshare-brain-mri']) {
      assert.equal(manifest.filter(asset => asset.dataset === dataset).length, 25);
    }
    const hashes = new Map(manifest.map(asset => [asset.file, asset.sha256]));
    assert.equal(new Set(hashes.values()).size, 100);
    for (const row of before) {
      const file = row.payload.image.asset;
      const bytes = await readFile(new URL('../data/images/' + file, import.meta.url));
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      if (row.payload.image.dataset === 'figshare-brain-mri') {
        assert.ok(bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0);
        for (let offset = 8; offset < bytes.length;) {
          const size = bytes.readUInt32BE(offset);
          assert.ok(['IHDR', 'IDAT', 'IEND'].includes(bytes.toString('ascii', offset + 4, offset + 8)));
          offset += size + 12;
        }
        const info = manifest.find(asset => asset.file === file);
        assert.deepEqual(Object.keys(info).sort(), ['dataset', 'file', 'sha256']);
      } else assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [128, 128]);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes.get(file));
    }
    const key = newKey();
    await api.request('POST', '/mock/v1/img/query', 400, { subjectKey: key });
    for (const invalid of [[], ['invalid'], ['rx', 'rx']]) await images(key, invalid, 400);
    const [first, ...parallel] = await Promise.all(Array.from({ length: 8 }, () => query('img', key)));
    const modalities = ['tac', 'eco', 'rx', 'rm'];
    const expectedDatasets = ['organamnist', 'breastmnist', 'pneumoniamnist', 'figshare-brain-mri'];
    const all = await images(key, modalities);
    for (const requested of [...modalities.map(type => [type]), ['rm', 'rx'], ['eco', 'tac', 'rm'], modalities]) {
      const result = await images(key, requested);
      assert.deepEqual(result.results, requested.map(type => all.results.find(item => item.modality === type)));
    }
    assert.deepEqual(all.results.map(item => item.data.image.dataset), expectedDatasets);
    assert.equal(all.results[2].data.image.code, first.data.image.code);
    assert.ok(first.available);
    assert.equal(first.version, 1);
    for (const same of parallel) assert.deepEqual(same, first);
    const codes = new Set();
    for (let i = 0; i < 12; i++) {
      const profile = await query('img', newKey());
      assert.ok(profile.available);
      codes.add(profile.data.image.code);
    }
    assert.ok(codes.size > 1);
    for (const dataset of ['organamnist', 'breastmnist', 'pneumoniamnist', 'figshare-brain-mri']) {
      const { asset } = before.find(row => row.payload.image.dataset === dataset).payload.image;
      const assetPath = api.origin + '/mock/v1/img/assets/' + asset;
      assert.equal((await fetch(assetPath)).status, 401);
      const response = await fetch(assetPath, { headers: { Authorization: 'Bearer ' + token } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/png');
      assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'), hashes.get(asset));
    }
    snapshots.push({ service: 'img', key, result: first });
    for (const origin of ['automatic', 'manual', 'unknown']) {
      const legacy = newKey();
      await pool.query("INSERT INTO siae_hra_apis.mock_profiles(service,subject_key,available,payload,origin,modality) VALUES ('img',$1,true,$2,$3,'rx')",
        [legacy, payloads.img, origin]);
      const profile = await query('img', legacy);
      if (origin === 'automatic') {
        assert.equal(profile.version, 2);
        assert.ok(profile.data.image);
        snapshots.push({ service: 'img', key: legacy, result: profile });
      } else assert.deepEqual(profile.data.reports, payloads.img.reports);
    }
  });

  await context.test('asigna perfiles disponibles de Laboratorio e Imágenes y valida acceso', async () => {
    for (const service of ['lab', 'img']) {
      await query(service, newKey(), 401, null);
      await query(service, newKey(), 403, 'token-ficticio-invalido');
      await query(service, '00000001', 400);
      const observed = new Set();
      for (let index = 0; index < 1; index++) {
        const key = newKey();
        const result = await query(service, key);
        assert.equal(result.simulated, true);
        assert.equal(result.version, 1);
        if (!result.available) assert.equal(result.data, null);
        else if (service === 'lab') {
          assert.match(result.data.results[0].exam, /simulado/);
          assert.match(result.data.results[0].result, /^Resultado ficticio /);
          assert.equal(result.data.results[0].status, 'disponible');
        } else {
          assert.match(result.data.image.code, /^(IMG|RM)-SIM-[0-9]{3}$/);
          assert.equal(result.data.reports[0].report, 'Ejemplo académico sin interpretación diagnóstica');
          assert.match(result.data.reports[0].date, /^\d{4}-\d{2}-\d{2}$/);
        }
        if (!observed.has(result.available)) snapshots.push({ service, key, result });
        observed.add(result.available);
        assert.deepEqual(await query(service, key), result);
      }
      assert.deepEqual(observed, new Set([true]));
    }
  });

  await context.test('CRUD versionado, datos validados y borrado lógico por servicio', async () => {
    const sharedKey = newKey();
    const independentKey = newKey();
    for (const service of ['lab', 'img']) {
      const path = `/mock/v1/${service}/records`;
      await api.request('POST', path, 400, { subjectKey: sharedKey, available: true, data: { name: 'ficticio' } });
      const created = await api.request('POST', path, 201, { subjectKey: sharedKey, available: true, data: payloads[service] });
      await api.request('POST', path, 409, { subjectKey: sharedKey, available: true, data: payloads[service] });
      const idPath = path + '/' + created.id;
      assert.deepEqual(await api.request('GET', idPath, 200), created);
      assert.ok((await api.request('GET', path, 200)).records.some(record => record.id === created.id));
      await api.request('POST', path, 201, { subjectKey: independentKey, available: false });
      assert.equal((await query(service, independentKey)).available, false);
      const updated = await api.request('PATCH', idPath, 200, { available: false });
      assert.equal(updated.version, created.version + 1);
      const deleted = await api.request('DELETE', idPath, 200);
      assert.equal(deleted.version, updated.version + 1);
      await api.request('GET', idPath, 404);
      const otherService = service === 'lab' ? 'img' : 'lab';
      await api.request('GET', `/mock/v1/${otherService}/records/${created.id}`, 404);
      const result = { available: false, data: null, simulated: true, version: deleted.version };
      assert.deepEqual(await query(service, sharedKey), result);
      snapshots.push({ service, key: sharedKey, result });
    }
  });

  await context.test('recibe órdenes idempotentes y las conserva tras reiniciar Express', async () => {
    const subjectKey = newKey();
    const body = { subjectKey, destination: 'lab' };
    const labKey = randomBytes(20).toString('hex');
    const imgKey = randomBytes(20).toString('hex');
    await order(body, labKey, 401, null);
    await order(body, labKey, 403, 'token-ficticio-invalido');
    await order(body, undefined, 400);
    await order({ ...body, destination: 'ficticio' }, labKey, 400);
    await order({ ...body, subjectKey: '00000001' }, labKey, 400);

    const concurrent = await Promise.all(Array.from({ length: 16 }, () => order(body, labKey, [200, 201])));
    const lab = concurrent[0];
    for (const result of concurrent) assert.deepEqual(result, lab);
    assert.equal(lab.simulated, true);
    assert.equal(lab.destination, 'lab');
    assert.equal(lab.status, 'pendiente');

    await order({ ...body, subjectKey: newKey() }, labKey, 409);
    const imgBody = { subjectKey, destination: 'img' };
    await order(imgBody, labKey, 409);
    const img = await order(imgBody, imgKey, 201);
    assert.notEqual(img.id, lab.id);
    assert.equal(img.destination, 'img');

    const { rows } = await pool.query(
      'SELECT count(*)::int AS count FROM siae_hra_apis.orders WHERE subject_key = $1',
      [subjectKey],
    );
    assert.equal(rows[0].count, 2);

    await api.stop();
    api = await startServer();
    assert.deepEqual(await api.request('GET', '/healthz', 200, undefined, null), { status: 'ok' });
    assert.deepEqual(await order(body, labKey, 200), lab);
    assert.deepEqual(await order(imgBody, imgKey, 200), img);
    for (const { service, key, result } of snapshots) assert.deepEqual(await query(service, key), result);
  });
});

test('API-T005: órdenes y solicitudes de farmacia y banco de sangre', { timeout: 60_000 }, async (context) => {
  let pool = createDatabasePool();
  const subjectKey = randomBytes(32).toString('hex');
  const otherKey = randomBytes(32).toString('hex');
  const keys = [subjectKey, otherKey];
  let api;
  context.after(async () => {
    try {
      await api?.stop();
      await pool.query('DELETE FROM siae_hra_apis.pharmacy_requests WHERE subject_key = ANY($1)', [keys]);
      await pool.query('DELETE FROM siae_hra_apis.orders WHERE subject_key = ANY($1)', [keys]);
      await pool.query('DELETE FROM siae_hra_apis.mock_profiles WHERE subject_key = ANY($1)', [keys]);
    } finally {
      await pool.end();
    }
  });

  api = await startServer();
  const post = (path, body, status, key, auth) => api.request(
    'POST', '/mock/v1/' + path, status, body, auth, key ? { 'Idempotency-Key': key } : {},
  );
  const orderKeys = new Map();
  const orders = new Map();
  const pharmacyKey = randomBytes(20).toString('hex');
  const pharmacyBody = {
    subjectKey, section: 'Sección ficticia', room: 'Sala de pruebas',
    bed: 'Cama DEMO', medication: 'Medicamento ficticio A', quantity: 2,
  };
  let pharmacy;

  await context.test('crea y recupera los cuatro destinos y gestiona la orden de sangre', async () => {
    for (const destination of ['lab', 'img', 'pharmacy', 'blood']) {
      const key = randomBytes(20).toString('hex');
      const order = await post('orders', { subjectKey, destination }, 201, key);
      assert.deepEqual(order, { simulated: true, id: order.id, destination, status: 'pendiente' });
      const path = '/mock/v1/orders/' + order.id;
      assert.deepEqual(await api.request('GET', path, 200), { ...order, subjectKey });
      assert.deepEqual(await post('orders', { subjectKey, destination }, 200, key), order);
      orderKeys.set(destination, key);
      orders.set(destination, order);
    }
    const blood = orders.get('blood');
    const path = '/mock/v1/orders/' + blood.id;
    await api.request('GET', path, 401, undefined, null);
    await api.request('PATCH', path, 400, { status: 'ficticio' });
    const updated = await api.request('PATCH', path, 200, { status: 'atendida' });
    assert.deepEqual(updated, { ...blood, subjectKey, status: 'atendida' });
    orders.set('blood', { ...blood, status: 'atendida' });
    await post('orders', { subjectKey, destination: 'blood' }, 401, orderKeys.get('blood'), null);
  });

  await context.test('valida farmacia, conserva la idempotencia y filtra por sujeto', async () => {
    await post('pharmacy', pharmacyBody, 401, pharmacyKey, null);
    await post('pharmacy', pharmacyBody, 403, pharmacyKey, 'token-ficticio-incorrecto');
    await post('pharmacy', pharmacyBody, 400);
    await post('pharmacy/query', { subjectKey }, 401, undefined, null);
    await post('pharmacy/query', { subjectKey: '00000001' }, 400);
    for (const field of ['section', 'room', 'bed', 'medication']) {
      const { [field]: _omitted, ...incomplete } = pharmacyBody;
      await post('pharmacy', incomplete, 400, pharmacyKey);
      await post('pharmacy', { ...pharmacyBody, [field]: '   ' }, 400, pharmacyKey);
    }
    for (const quantity of [0, -1, 1.5, '2', 2147483648]) {
      await post('pharmacy', { ...pharmacyBody, quantity }, 400, pharmacyKey);
    }
    const concurrent = await Promise.all(Array.from({ length: 16 }, () =>
      post('pharmacy', pharmacyBody, [200, 201], pharmacyKey),
    ));
    pharmacy = concurrent[0];
    assert.deepEqual(pharmacy, { simulated: true, id: pharmacy.id, ...pharmacyBody, status: 'pendiente' });
    for (const response of concurrent) assert.deepEqual(response, pharmacy);
    await post('pharmacy', { ...pharmacyBody, quantity: 3 }, 409, pharmacyKey);

    const path = '/mock/v1/pharmacy/' + pharmacy.id;
    assert.deepEqual(await api.request('GET', path, 200), pharmacy);
    assert.deepEqual(await post('pharmacy/query', { subjectKey }, 200), { simulated: true, records: [pharmacy] });
    assert.deepEqual(await post('pharmacy/query', { subjectKey: otherKey }, 200), { simulated: true, records: [] });
    await api.request('PATCH', path, 400, { room: '' });
    await api.request('PATCH', path, 400, { quantity: 0 });
    await api.request('PATCH', path, 400, { subjectKey: otherKey });
    const changed = await api.request('PATCH', path, 200, { bed: 'Cama DEMO B', quantity: 3, status: 'atendida' });
    pharmacy = { ...pharmacy, bed: 'Cama DEMO B', quantity: 3, status: 'atendida' };
    assert.deepEqual(changed, pharmacy);
    assert.deepEqual(await post('pharmacy', pharmacyBody, 200, pharmacyKey), pharmacy);

    const { rows } = await pool.query(
      'SELECT count(*)::int AS count FROM siae_hra_apis.pharmacy_requests WHERE subject_key = $1', [subjectKey],
    );
    assert.equal(rows[0].count, 1);
  });

  await context.test('persiste perfiles, órdenes y solicitudes y conserva las claves eliminadas', async () => {
    const fixtures = {
      hc,
      insurance,
      lab: { results: [{ date: '2025-05-12', exam: 'Hemograma simulado', result: 'Resultado ficticio A', status: 'disponible' }] },
      img: { reports: [{ date: '2025-05-12', study: 'Radiografía simulada', report: 'Informe ficticio A' }] },
    };
    const snapshots = [];
    const lookup = (service, key) => post(service + '/query', service === 'img'
      ? { subjectKey: key, modalities: ['rx', 'tac', 'eco', 'rm'] } : { subjectKey: key }, 200);
    for (const [service, data] of Object.entries(fixtures)) {
      await post(service + '/records', { subjectKey, available: true, data }, 201);
      await post(service + '/records', { subjectKey: otherKey, available: false }, 201);
      for (const key of keys) {
        const profile = await lookup(service, key);
        assert.equal(service === 'img' ? profile.results.every(item => item.available) : profile.available, key === subjectKey);
        snapshots.push({ service, key, profile });
      }
    }
    await api.stop();
    if (process.env.API_T005_RESTART_POSTGRES === '1') {
      await pool.end();
      pool = createDatabasePool();
      await runFile('docker', ['compose', 'restart', 'postgres'], { timeout: 30000 });
      await runFile('docker', ['compose', 'up', '-d', '--wait'], { timeout: 30000 });
    }
    api = await startServer();
    assert.deepEqual(await api.request('GET', '/healthz', 200, undefined, null), { status: 'ok' });
    for (const { service, key, profile } of snapshots) {
      assert.deepEqual(await lookup(service, key), profile);
    }
    for (const [destination, order] of orders) {
      const path = '/mock/v1/orders/' + order.id;
      assert.deepEqual(await api.request('GET', path, 200), { ...order, subjectKey });
      assert.deepEqual(await post('orders', { subjectKey, destination }, 200, orderKeys.get(destination)), order);
    }
    const pharmacyPath = '/mock/v1/pharmacy/' + pharmacy.id;
    assert.deepEqual(await api.request('GET', pharmacyPath, 200), pharmacy);
    assert.deepEqual(await post('pharmacy/query', { subjectKey }, 200), { simulated: true, records: [pharmacy] });
    assert.equal((await api.request('DELETE', pharmacyPath, 200)).status, 'cancelada');
    await api.request('GET', pharmacyPath, 404);
    await api.request('PATCH', pharmacyPath, 404, { quantity: 4 });
    assert.deepEqual(await post('pharmacy/query', { subjectKey }, 200), { simulated: true, records: [] });
    await post('pharmacy', pharmacyBody, 409, pharmacyKey);

    const orderPath = '/mock/v1/orders/' + orders.get('blood').id;
    assert.equal((await api.request('DELETE', orderPath, 200)).status, 'cancelada');
    await api.request('GET', orderPath, 404);
    await post('orders', { subjectKey, destination: 'blood' }, 409, orderKeys.get('blood'));
  });
});

test('API-T006: contrato y confidencialidad de las rutas HTTP', { timeout: 30_000 }, async (context) => {
  const api = await startServer();
  context.after(() => api.stop());
  const id = '12345678-1234-4234-8234-123456789abc';
  const routes = [];
  for (const service of ['hc', 'lab', 'img', 'insurance']) {
    const root = '/mock/v1/' + service;
    routes.push(['POST', root + '/query'], ['GET', root + '/records'], ['POST', root + '/records']);
    for (const method of ['GET', 'PATCH', 'DELETE']) routes.push([method, root + '/records/' + id]);
  }
  for (const resource of ['orders', 'pharmacy']) {
    const root = '/mock/v1/' + resource;
    routes.push(['POST', root]);
    for (const method of ['GET', 'PATCH', 'DELETE']) routes.push([method, root + '/' + id]);
  }
  routes.push(['POST', '/mock/v1/pharmacy/query']);

  await context.test('rechaza acceso anónimo y token incorrecto en las 33 operaciones privadas', async () => {
    assert.equal(routes.length, 33);
    for (const [method, path] of routes) {
      for (const [status, authorization] of [[401, null], [403, 'token-ficticio-rechazado']]) {
        const response = await api.request(method, path, status, undefined, authorization);
        assert.deepEqual(Object.keys(response).sort(), ['error', 'simulated']);
        assert.equal(response.simulated, true);
        assert.ok(!JSON.stringify(response).includes('token-ficticio-rechazado'));
      }
    }
    assert.deepEqual(await api.request('GET', '/healthz', 200, undefined, null), { status: 'ok' });
  });

  await context.test('valida entradas sin reflejar cuerpos, identificadores ni rutas', async () => {
    const fieldMarker = 'marcador-ficticio-no-reflejado';
    for (const service of ['hc', 'lab', 'img', 'insurance', 'pharmacy']) {
      const path = '/mock/v1/' + service + '/query';
      const malformed = await api.request('POST', path, 400, '{"subjectKey":"' + fieldMarker + '"');
      const rejected = await api.request('POST', path, 400, { subjectKey: '00000001', name: fieldMarker });
      for (const result of [malformed, rejected]) {
        assert.equal(result.simulated, true);
        assert.ok(!JSON.stringify(result).includes(fieldMarker));
        assert.ok(!JSON.stringify(result).includes('00000001'));
      }
    }
    assert.deepEqual(await api.request('GET', '/mock/v1/orders/%ZZ', 400), {
      simulated: true, error: 'Ruta inválida.',
    });
    const unknown = '/mock/v1/' + fieldMarker;
    await api.request('GET', unknown, 401, undefined, null);
    assert.deepEqual(await api.request('GET', unknown, 404), { simulated: true, error: 'Ruta no encontrada.' });
  });

  await context.test('la falta de configuración del token falla de forma cerrada', async () => {
    const unconfigured = await startServer({ MOCK_INTERNAL_TOKEN: '' });
    try {
      await unconfigured.request('GET', '/mock/v1/lab/records', 401, undefined, null);
      const error = await unconfigured.request('GET', '/mock/v1/lab/records', 503);
      assert.deepEqual(error, { simulated: true, error: 'Servicio no disponible.' });
      assert.deepEqual(await unconfigured.request('GET', '/healthz', 200, undefined, null), { status: 'ok' });
    } finally {
      await unconfigured.stop();
    }
  });
});
