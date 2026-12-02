import express from 'express';
import { clinicalRouter } from './clinical-router';
import { createDatabasePool } from './database';
import { handleMockError, mockError, protectedMockRouter } from './mock-http';
import { ordersRouter } from './orders-router';
import { pharmacyRouter } from './pharmacy-router';

const app = express();
app.disable('x-powered-by');
const host = process.env.HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 3001);

app.get('/healthz', (_request, response) => {
  response.json({ status: 'ok' });
});

const pool = createDatabasePool();
pool.on('error', () => console.error('Conexión inactiva de PostgreSQL interrumpida.'));
const token = process.env.MOCK_INTERNAL_TOKEN;
for (const service of ['hc', 'insurance', 'lab', 'img'] as const) {
  app.use(`/mock/v1/${service}`, clinicalRouter(pool, service, token));
}
app.use('/mock/v1/orders', ordersRouter(pool, token));
app.use('/mock/v1/pharmacy', pharmacyRouter(pool, token));
app.use('/mock/v1', protectedMockRouter(token));
app.use((_request, response) => mockError(response, 404, 'Ruta no encontrada.'));
app.use(handleMockError);

const server = app.listen(port, host, () => {
  const address = server.address();
  if (address && typeof address !== 'string') {
    console.log(`SIAE-HRA APIs escucha en ${host}:${address.port}`);
  }
});
