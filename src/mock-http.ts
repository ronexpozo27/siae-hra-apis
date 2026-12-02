import { createHash, timingSafeEqual } from 'node:crypto';
import express, { Router, type ErrorRequestHandler, type NextFunction, type Request, type Response } from 'express';

export function mockError(response: Response, status: number, message: string): void {
  response.status(status).json({ simulated: true, error: message });
}

export function validateMockId(_request: Request, response: Response, next: NextFunction, id: string): void {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    return mockError(response, 400, 'Identificador de registro inválido.');
  }
  next();
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

export function protectedMockRouter(token: string | undefined): Router {
  const router = Router();
  const expected = token ? digest(token) : undefined;

  router.use((request, response, next) => {
    const bearer = /^Bearer (\S+)$/i.exec(request.get('Authorization') ?? '');
    if (!bearer) {
      response.set('WWW-Authenticate', 'Bearer');
      return mockError(response, 401, 'Autenticación requerida.');
    }
    if (!expected) return mockError(response, 503, 'Servicio no disponible.');
    if (!timingSafeEqual(expected, digest(bearer[1]))) return mockError(response, 403, 'Acceso denegado.');
    next();
  });

  router.use(express.json({ limit: '16kb' }));
  return router;
}

export const handleMockError: ErrorRequestHandler = (failure: unknown, _request, response, _next) => {
  if (failure instanceof URIError) return mockError(response, 400, 'Ruta inválida.');
  const type = typeof failure === 'object' && failure !== null && 'type' in failure ? failure.type : undefined;
  if (type === 'entity.parse.failed' || type === 'entity.too.large'
    || type === 'charset.unsupported' || type === 'encoding.unsupported' || type === 'request.size.invalid') {
    return mockError(response, 400, 'Cuerpo JSON inválido.');
  }
  mockError(response, 503, 'Servicio no disponible.');
};
