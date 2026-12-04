# siae-hra-apis
MVP académico de seis APIs simuladas, con repositorio independiente y despliegue manual en Cloud Run. El plan consta de siete tareas. Leer AGENTS.md y specs/spec.md, plan.md, tasks.md y contract.md.

## Arranque local

Desde `siae-hra-apis`, con Node.js 26 y Docker Compose, crea `.env` a partir de
`.env.example` si aún no existe. Asigna una contraseña local a
`POSTGRES_PASSWORD` antes de levantar PostgreSQL y configura un token propio en
`MOCK_INTERNAL_TOKEN` para consultar o gestionar perfiles. Git ignora `.env`.

```powershell
docker compose config --quiet
docker compose up -d --wait
npm.cmd ci --engine-strict
npm.cmd run build
npm.cmd run db:migrate
npm.cmd start
```

Con la configuración local, `GET /healthz` en `http://127.0.0.1:3001/healthz`
responde HTTP 200 con `{"status":"ok"}`. PostgreSQL escucha en
`127.0.0.1:25432`, con la base `siae_hra_apis` y el volumen
`siae-hra-apis_postgres-data`, propios de este proyecto. Si se configura
`DATABASE_URL`, tiene prioridad para la conexión de Node.js.

`npm.cmd run db:migrate` aplica los archivos de `database/migrations/` y
registra cuáles se aplicaron. Para detener el PostgreSQL local y conservar sus
datos, usa `docker compose stop`.

## Pruebas locales

Con PostgreSQL activo y el código compilado, ejecuta `npm.cmd run db:migrate`
y luego `npm.cmd test`. La suite cubre los seis servicios, las 33 operaciones
privadas y `GET /healthz`. Las pruebas usan claves ficticias y limpian las filas
que crean.

## Consultas y gestión de perfiles simulados

La migración `006_clinical_history_templates.sql` crea 100 plantillas sintéticas (`HC-SIM-001` a `HC-SIM-100`). El seed puede repetirse. Cada `subjectKey` nuevo de `hc` recibe una copia aleatoria persistente en `mock_profiles`. Los perfiles previos, incluso ausencias y bajas lógicas, conservan su resultado. La respuesta mantiene `attentions` y añade `summary` para las nuevas asignaciones. Editar las revisiones afecta solo a la copia del sujeto. La migración `007_mock_profile_origin.sql` añade procedencia. Las ausencias de generación automática identificables se recuperan al consultar el sujeto. Una ausencia histórica sin procedencia se conserva hasta confirmar su origen.

La migración `008_lab_result_templates.sql` crea exactamente 100 perfiles `LAB-SIM-001` a `LAB-SIM-100`. Las nuevas claves reciben una copia aleatoria y persistente. La API conserva `results` y añade `panel` en los perfiles de catálogo. Solo se recuperan ausencias de procedencia automática comprobada; las manuales, las ambiguas y las bajas se conservan. La migración `009_upgrade_legacy_lab_results.sql` asigna un panel a los resultados antiguos de origen automático comprobado y conserva los desconocidos hasta que se confirme su conversión.

La migración `010_image_study_templates.sql` incorpora 75 referencias MedMNIST+. La migración `012_mri_study_templates.sql` agrega 25 resonancias de Jun Cheng (Figshare), `RM-SIM-001` a `RM-SIM-025`. El catálogo reúne 100 referencias académicas con asignación persistente por `subjectKey`. Para consultar Imágenes, envía `{"subjectKey":"…","modalities":["tac","eco","rx","rm"]}` con al menos una modalidad distinta a `POST /mock/v1/img/query`. Devuelve `{simulated:true, results:[...]}` con un perfil por modalidad y en el orden solicitado. `013_image_modalities.sql` conserva los códigos existentes y amplía la clave de persistencia. Las bajas antiguas sin modalidad se conservan a nivel de sujeto. El endpoint protegido `GET /mock/v1/img/assets/{name}` entrega los PNG. La migración `011_legacy_image_profile_origin.sql` reconoce únicamente el origen automático demostrable. Los registros manuales, las bajas y los de origen indeterminado se conservan. Consulta [la atribución y licencia](data/images/ATTRIBUTION.md). Los NPZ originales se conservan localmente en `data/datasets` y se excluyen de Git. El ZIP original de Figshare se descarga temporalmente y se excluye de Git. `scripts/export-figshare-mri.py` verifica su MD5 y extrae solo la matriz de píxeles usando h5py y Pillow. `scripts/export-medmnist.ps1` verifica los MD5 oficiales y vuelve a generar las muestras y su manifiesto.

Usa `hc` para historial clínico, `insurance` para seguros, `lab` para laboratorio
e `img` para imágenes en las rutas bajo
`/mock/v1/{service}`. Envía `Authorization: Bearer <token-del-servicio>` y
`Content-Type: application/json` en las solicitudes con cuerpo. Usa HTTPS fuera
del entorno local. `GET /healthz` es público.

| Método y ruta | Operación |
| --- | --- |
| `POST /mock/v1/{service}/query` | Recupera el perfil o lo genera una vez. |
| `GET /mock/v1/{service}/records` | Lista registros como `{"simulated":true,"records":[...]}`. |
| `POST /mock/v1/{service}/records` | Crea un perfil, da de alta un perfil ausente o reactiva un registro eliminado. Devuelve HTTP 201. |
| `GET /mock/v1/{service}/records/{id}` | Devuelve un registro por UUID. |
| `PATCH /mock/v1/{service}/records/{id}` | Actualiza `available` y `data`, e incrementa la versión. |
| `DELETE /mock/v1/{service}/records/{id}` | Oculta el registro y devuelve el perfil vacío versionado. Las consultas posteriores conservan esa ausencia. |

El cuerpo de consulta admite solo `subjectKey`, el HMAC-SHA256 del sujeto en
64 caracteres hexadecimales minúsculos. Ejemplo con una clave ficticia:

```json
{"subjectKey":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}
```

Ejemplos de respuesta de consulta para historial clínico, seguro y ausencia:

```json
{"simulated":true,"available":true,"data":{"attentions":[{"date":"2025-05-12","type":"Control simulado"}]},"version":1}
```

```json
{"simulated":true,"available":true,"data":{"insurer":"SIS"},"version":1}
```

```json
{"simulated":true,"available":false,"data":null,"version":1}
```

Para crear un registro, envía `subjectKey`, `available` y `data`. Las respuestas
individuales de gestión incluyen también `id` y `subjectKey`. Para cambiar el
estado a ausente, envía `{"available":false,"data":null}` en el PATCH.
Un perfil disponible debe incluir sus datos completos. HC admite de 1 a 20
atenciones con fecha `AAAA-MM-DD` y tipo `Evaluación simulada`,
`Control simulado` o `Seguimiento simulado`. Seguros admite SIS, EsSalud,
MAPFRE, Pacífico, Rímac, La Positiva y Sanitas en la generación nueva. Los perfiles existentes conservan su valor, incluido Otra.

Los errores devuelven `simulated: true` y un mensaje `error`. Los códigos son
`400` para entrada inválida, `401` sin autenticación, `403` con token incorrecto,
`404` para ruta o registro inexistente o eliminado, `409` para conflicto y
`503` para indisponibilidad.

### Laboratorio e imágenes

Envía `POST /mock/v1/lab/query` con el mismo formato
`{"subjectKey":"..."}` descrito arriba. Una consulta sin resultados devuelve
`available: false` con `data: null` y conserva esa ausencia en consultas posteriores.

Ejemplo de laboratorio:

```json
{"simulated":true,"available":true,"data":{"results":[{"date":"2025-05-12","exam":"Hemograma simulado","result":"Resultado ficticio A","status":"disponible"}]},"version":1}
```

Ejemplo de imágenes:

```json
{"simulated":true,"available":true,"data":{"reports":[{"date":"2025-05-12","study":"Radiografía simulada","report":"Informe ficticio A"}]},"version":1}
```

Para crear o editar un perfil disponible, usa la misma estructura de `data`
con 1 a 20 elementos y fechas `AAAA-MM-DD`. Los exámenes admitidos son
`Hemograma simulado` y `Panel simulado de laboratorio`, con `Resultado ficticio A`
o `Resultado ficticio B` y estado `disponible`. Los estudios admitidos son
`Radiografía simulada` y `Ecografía simulada`, con `Informe ficticio A`
o `Informe ficticio B`.

### Órdenes simuladas

`POST /mock/v1/orders` requiere el mismo token Bearer y el encabezado
`Idempotency-Key`. Usa una clave opaca única por orden y reutilízala al reintentar.
Solicitud de ejemplo con `Idempotency-Key: orden-ficticia-001`:

```json
{"subjectKey":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","destination":"lab"}
```

Los destinos son `lab`, `img`, `pharmacy` y `blood`. La primera recepción devuelve
HTTP 201. Una repetición con la misma clave, sujeto y destino devuelve HTTP 200
con el mismo identificador y estado. Cambiar el sujeto o destino con una clave
ya usada devuelve HTTP 409. La orden queda pendiente en el simulador.

```json
{"simulated":true,"id":"6577ecb5-5d7a-4bc1-b31b-b84d390ffe59","destination":"lab","status":"pendiente"}
```

`GET /mock/v1/orders/{id}` recupera la orden por UUID e incluye `subjectKey`.
`PATCH /mock/v1/orders/{id}` actualiza el estado, por ejemplo
`{"status":"atendida"}`. `DELETE /mock/v1/orders/{id}` cancela y oculta la orden.
Los estados son `pendiente`, `atendida` y `cancelada`, todos simulados.

### Solicitudes simuladas de farmacia

Usa el token Bearer en todas las rutas y `Idempotency-Key` al crear una
solicitud. Ejemplo de `POST /mock/v1/pharmacy`:

```json
{"subjectKey":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","section":"Sección ficticia","room":"Sala DEMO","bed":"Cama DEMO","medication":"Medicamento ficticio A","quantity":2}
```

`section`, `room`, `bed` y `medication` son textos obligatorios de hasta 100
caracteres. `quantity` es un entero positivo que cabe en un `integer` de
PostgreSQL. Usa etiquetas ficticias en esos campos.

Ejemplo de respuesta HTTP 201:

```json
{"simulated":true,"id":"28f62b4d-1e60-4edb-a199-ab2673d43018","subjectKey":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","section":"Sección ficticia","room":"Sala DEMO","bed":"Cama DEMO","medication":"Medicamento ficticio A","quantity":2,"status":"pendiente"}
```

| Método y ruta | Operación |
| --- | --- |
| `POST /mock/v1/pharmacy/query` | Recibe `{"subjectKey":"..."}` y devuelve `{"simulated":true,"records":[...]}`. Si no hay solicitudes visibles, `records` es vacío. |
| `GET /mock/v1/pharmacy/{id}` | Recupera una solicitud por UUID. |
| `PATCH /mock/v1/pharmacy/{id}` | Actualiza uno o más campos de sección, sala, cama, medicamento, cantidad o estado. |
| `DELETE /mock/v1/pharmacy/{id}` | Cancela y oculta la solicitud. |

En ambos recursos, repetir la solicitud de creación original con la misma
clave devuelve HTTP 200 con el recurso y su estado actual. Usar la misma clave
con otros datos o después del borrado devuelve HTTP 409. La clave se conserva
tras el borrado lógico y el recurso oculto devuelve HTTP 404 por UUID.

### Consumo desde el backend de `siae-hra`

Configura en el backend del monolito `MOCK_BASE_URL` con la URL del simulador
(`http://127.0.0.1:3001` en desarrollo) y `MOCK_INTERNAL_TOKEN` con el mismo valor
que usa el simulador. El navegador llama al monolito. El backend conserva el
token y `MOCK_HMAC_SECRET` como secretos y genera la clave de sujeto después
de validar el DNI como cadena de ocho dígitos:

```ts
import { createHmac } from 'node:crypto';

const subjectKey = createHmac('sha256', mockHmacSecret)
  .update(dniValidado, 'utf8')
  .digest('hex');
```

- Envía solo `subjectKey` en el cuerpo de las consultas. El simulador recibe
  la clave opaca y el monolito conserva el DNI, los nombres y el secreto HMAC.
  Conserva el mismo secreto HMAC para mantener el vínculo con los perfiles.
- Envía `Authorization: Bearer <token-del-servicio>` y
  `Content-Type: application/json` en las solicitudes con cuerpo. Usa un
  timeout HTTP y HTTPS fuera de desarrollo. Evita registrar los tokens,
  encabezados de autenticación y cuerpos de las solicitudes.
- En perfiles, HTTP 200 con `available: false` indica una ausencia persistida.
  En farmacia, HTTP 200 con `records: []` indica que el sujeto no tiene
  solicitudes visibles. Un error HTTP, un timeout o un fallo de red se trata
  como fallo de integración.
- Al crear una orden o solicitud, genera una `Idempotency-Key` opaca y guárdala
  antes de enviar junto con el cuerpo original. Reutiliza ambos al reintentar.
  Conserva el `id` remoto de la respuesta para consultar, editar o cancelar.
  Un HTTP 409 requiere revisar el conflicto antes de intentar otro envío.
- Consume el simulador mediante HTTP y utiliza su identificador de registro
  para las rutas de gestión. La base PostgreSQL de este servicio es independiente.

### Verificación con reinicio de PostgreSQL

Para comprobar la persistencia de perfiles disponibles y ausentes, órdenes y
solicitudes tras reiniciar Express y el PostgreSQL local de este proyecto,
ejecuta en PowerShell:

```powershell
$env:API_T005_RESTART_POSTGRES = '1'
node --env-file-if-exists=.env --test --test-concurrency=1 tests/clinical-api.test.mjs
Remove-Item Env:API_T005_RESTART_POSTGRES
```

## Seguros simulados

La migración `014_insurance_catalog.sql` registra diez planes activos y la entrada inactiva SEG-011 para un estado simulado independiente. La asignación usa los pesos del catálogo. Los registros conocidos reciben una referencia de plan sin cambiar el nombre previamente guardado. SIS, EsSalud u Otra sin equivalencia concreta se conservan. El catálogo activo está en `GET /mock/v1/insurance/catalog`.
