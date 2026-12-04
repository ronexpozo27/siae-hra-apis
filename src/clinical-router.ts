import { resolve } from 'node:path';
import type { Router } from 'express';
import type { Pool } from 'pg';
import { generateClinicalProfile, objectBody, parseProfile } from './clinical-profiles';
import { handleMockError, mockError as error, protectedMockRouter, validateMockId } from './mock-http';
import { getOrCreateMockProfile, validSubjectKey, type MockService } from './mock-profiles';
import { isModality, queryImages, readModalities } from './image-profiles';
import { insuranceByCode, insuranceCatalog } from './insurance-catalog';
import { profileRecords } from './profile-records';

export function clinicalRouter(pool: Pool, service: MockService, token: string | undefined): Router {
  const router = protectedMockRouter(token);
  const records = profileRecords(pool, service);
  router.param('id', validateMockId);

  if (service === 'insurance') router.get('/catalog', async (_request, response) => {
    response.json({ simulated: true, plans: await insuranceCatalog(pool) });
  });

  function writeProfile(body: Record<string, unknown>) {
    if (service === 'insurance' && body.available === true && objectBody(body.data)
      && Object.keys(body.data).length === 1 && Object.hasOwn(body.data, 'code')) {
      return insuranceByCode(pool, body.data.code);
    }
    return parseProfile(service, body);
  }

  if (service === 'img') router.get('/assets/:name', (request, response, next) => {
    const name = request.params.name;
    if (!/^(organamnist|breastmnist|pneumoniamnist|rm-sim)-(00[1-9]|01[0-9]|02[0-5])\.png$/.test(name)) {
      return error(response, 404, 'Imagen de referencia no encontrada.');
    }
    response.set('Cache-Control', 'private, no-store');
    response.sendFile(name, { root: resolve(__dirname, '../data/images'), cacheControl: false }, failure => {
      if (failure && !response.headersSent) return error(response, 404, 'Imagen de referencia no encontrada.');
      if (failure) next(failure);
    });
  });

  router.post('/query', async (request, response) => {
    const body: unknown = request.body;
    if (service === 'img') {
      if (!objectBody(body) || Object.keys(body).length !== 2 || !validSubjectKey(body.subjectKey)) {
        return error(response, 400, 'Se requieren subjectKey y modalidades.');
      }
      const requested = readModalities(body.modalities);
      if (!requested) return error(response, 400, 'Selecciona modalidades válidas sin repetir.');
      response.json({ simulated: true, results: await queryImages(pool, body.subjectKey, requested) });
      return;
    }
    if (!objectBody(body) || Object.keys(body).length !== 1 || !validSubjectKey(body.subjectKey)) {
      return error(response, 400, 'subjectKey inválido.');
    }
    const profile = await getOrCreateMockProfile(pool, service, body.subjectKey, client => generateClinicalProfile(service, client));
    response.json(profile);
  });

  router.get('/records', async (_request, response) => {
    response.json({ simulated: true, records: await records.list() });
  });

  router.post('/records', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || !validSubjectKey(body.subjectKey)
      || Object.keys(body).some(key => !['subjectKey', 'available', 'data', ...(service === 'img' ? ['modality'] : [])].includes(key))) {
      return error(response, 400, 'Registro inválido.');
    }
    const profile = await writeProfile(body);
    if (!profile) return error(response, 400, 'Datos simulados inválidos.');
    const modality = body.modality;
    if (modality !== undefined && !isModality(modality)) return error(response, 400, 'Modalidad inválida.');
    const record = await records.create(body.subjectKey, profile, modality);
    if (!record) return error(response, 409, 'El perfil ya existe.');
    response.status(201).json({ simulated: true, ...record });
  });

  router.get('/records/:id', async (request, response) => {
    const record = await records.find(request.params.id);
    if (!record) return error(response, 404, 'Registro no encontrado.');
    response.json({ simulated: true, ...record });
  });

  router.patch('/records/:id', async (request, response) => {
    const body: unknown = request.body;
    if (!objectBody(body) || Object.keys(body).some(key => !['available', 'data'].includes(key))) {
      return error(response, 400, 'Registro inválido.');
    }
    const profile = await writeProfile(body);
    if (!profile) return error(response, 400, 'Datos simulados inválidos.');
    const record = await records.update(request.params.id, profile);
    if (!record) return error(response, 404, 'Registro no encontrado.');
    response.json({ simulated: true, ...record });
  });

  router.delete('/records/:id', async (request, response) => {
    const record = await records.remove(request.params.id);
    if (!record) return error(response, 404, 'Registro no encontrado.');
    response.json({ simulated: true, ...record });
  });

  router.use(handleMockError);
  return router;
}
