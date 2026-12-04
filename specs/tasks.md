# Tareas MVP

Ejecutar una tarea por vez. Registrar evidencia y marcarla únicamente al cumplir su aceptación.

## API-T001 — Inicialización e infraestructura local
- [x] Express TypeScript, PostgreSQL independiente en Compose, configuración, migración inicial y `GET /healthz`.
- Aceptación: el servicio compila e inicia, `GET /healthz` responde, PostgreSQL acepta conexiones y los datos persisten tras reiniciar el contenedor.
- Evidencia: la instalación limpia y la compilación pasaron con Node.js 26.14.0. Compose levantó PostgreSQL en el puerto 25432 con volumen propio. El cliente Node.js se conectó a `siae_hra_apis` y `GET /healthz` devolvió HTTP 200. La migración se ejecutó dos veces sin duplicar el registro. La fila de prueba y el registro de migración persistieron tras reiniciar PostgreSQL.

## API-T002 — Generador persistente
- [x] Perfil aleatorio por servicio y subjectKey, guardar ausencia, UNIQUE y upsert concurrente.
- Aceptación: Repetición, concurrencia y reinicio conservan respuesta.
- Evidencia: compilación y pruebas de integración correctas. Veinte consultas concurrentes desde dos pools generaron una sola fila y la misma respuesta. Se verificaron claves y servicios independientes, ausencia estable y perfiles idénticos tras reiniciar Express y PostgreSQL. Las migraciones repetidas conservaron sus registros y `GET /healthz` respondió HTTP 200 antes y después del reinicio.

## API-T003 — HC y seguros
- La migración `014_insurance_catalog.sql` registra diez planes activos y la entrada inactiva SEG-011 para un estado simulado independiente. La asignación usa los pesos del catálogo. Los registros conocidos reciben una referencia de plan sin cambiar el nombre previamente guardado. SIS, EsSalud u Otra sin equivalencia concreta se conservan. El catálogo activo está en `GET /mock/v1/insurance/catalog`.
- Mejora local de HC: 100 plantillas sintéticas, asignación aleatoria persistente para claves nuevas y conservación de perfiles previos. Seed idempotente, asignación concurrente y reinicios verificados. Recuperación de ausencias de origen automático con conservación de bajas y ausencias manuales (24 pruebas).
- Mejora local: los nuevos perfiles pueden generar Sanitas y conservan los siete tipos del catálogo solicitado. Los resultados previos, incluido Otra, se preservan. Compilación y 22 pruebas aprobadas, con persistencia verificada.
- [x] Consultas y CRUD de datos sintéticos.
- Aceptación: Disponibilidad coherente y estable.
- Evidencia: compilación y 10 pruebas locales aprobadas, incluidas las regresiones de API-T002. Las consultas y el CRUD preservaron disponibilidad, datos y versión por servicio y sujeto. Se comprobaron las respuestas disponibles y ausentes después de reiniciar Express, la ausencia persistente al eliminar, los rechazos 400/401/403, la respuesta 503 ante fallo de PostgreSQL y `GET /healthz` público con HTTP 200.

## API-T004 — Laboratorio e imágenes
- Imágenes: 100 referencias académicas de MedMNIST+ y Figshare, con 25 por modalidad con atribución CC BY 4.0, asignación persistente y descarga autenticada de PNG. Selección de una a cuatro modalidades y persistencia por sujeto y modalidad verificadas.
- Laboratorio: 100 plantillas idempotentes, asignación persistente, recuperación de ausencias automáticas y conservación de cambios manuales. Se verificaron concurrencia y reinicios de Express y PostgreSQL.
- [x] Consultas y CRUD sintéticos; recepción de órdenes.
- Aceptación: Resultados estables y órdenes idempotentes.
- Evidencia: compilación, migraciones repetibles y 14 pruebas locales aprobadas. Laboratorio e imágenes conservaron resultados disponibles y ausentes, y el CRUD mantuvo el versionado y borrado lógico. Dieciséis envíos concurrentes con la misma clave devolvieron la misma orden. Los perfiles y la orden se conservaron tras reiniciar Express y PostgreSQL, con `GET /healthz` en HTTP 200.

## API-T005 — Farmacia y sangre
- [x] Órdenes y solicitudes con estados y CRUD; cantidad y ubicación.
- Aceptación: Sin duplicados ni envíos reales.
- Evidencia: compilación y migraciones correctas, 18 pruebas de la suite completa aprobadas y 13 pruebas HTTP aprobadas en la ejecución con reinicio real de Express y PostgreSQL. Se verificaron los cuatro destinos, CRUD, validación de ubicación y cantidades, autenticación e idempotencia. Dieciséis altas concurrentes devolvieron una sola solicitud de farmacia. Los estados son simulados y los recursos quedan en PostgreSQL local.

## API-T006 — Validar APIs
- [x] Contratos, autenticación interna, pruebas, documentación.
- Aceptación: Acceso no autorizado rechazado; pruebas verdes.
- Evidencia: 22 pruebas locales aprobadas. Las 33 operaciones privadas rechazaron acceso sin token o con token incorrecto. Una ejecución adicional con 17 pruebas HTTP confirmó que perfiles de los cuatro servicios, órdenes de los cuatro destinos y solicitudes de farmacia conservan datos tras reiniciar Express y PostgreSQL. La revisión de Git excluyó secretos y artefactos locales, y npm audit devolvió cero vulnerabilidades conocidas.

## API-T007 — Despliegue manual
- [ ] Dockerfile y despliegue manual a un servicio Cloud Run independiente.
- Aceptación: HTTPS autenticado, smoke y persistencia tras redeploy.

