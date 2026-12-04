CREATE TABLE IF NOT EXISTS siae_hra_apis.insurance_catalog (
  code text PRIMARY KEY CHECK (code ~ '^SEG-(00[1-9]|01[01])$'),
  name text UNIQUE NOT NULL,
  kind text NOT NULL,
  description text NOT NULL,
  coverage text NOT NULL,
  source_url text NOT NULL CHECK (source_url LIKE 'https://%'),
  active boolean NOT NULL,
  weight integer NOT NULL CHECK (weight > 0),
  CHECK (active = (code <> 'SEG-011'))
);

INSERT INTO siae_hra_apis.insurance_catalog (code, name, kind, description, coverage, source_url, weight, active)
VALUES
  ('SEG-001', 'SIS Gratuito', 'Público subsidiado', 'Plan para personas en pobreza y otros grupos incluidos por norma.', 'Financia medicamentos, procedimientos y otras prestaciones del SIS según las condiciones del plan.', 'https://www.gob.pe/130-planes-del-seguro-integral-de-salud-sis', 35, true),
  ('SEG-002', 'SIS Para Todos', 'Público subsidiado', 'Plan para residentes que no cuentan con otro seguro de salud.', 'Financia atenciones en establecimientos públicos según el plan de beneficios del SIS.', 'https://www.gob.pe/130-planes-del-seguro-integral-de-salud-sis', 20, true),
  ('SEG-003', 'EsSalud Regular', 'Seguridad social contributiva', 'Régimen regular para trabajadores y beneficiarios acreditados.', 'Incluye prevención, consulta, hospitalización y rehabilitación según las condiciones de cobertura.', 'https://www.gob.pe/194-tipos-de-seguros-en-el-seguro-social-de-salud-del-peru-essalud', 15, true),
  ('SEG-004', 'EsSalud +Salud', 'Seguridad social potestativa', 'Afiliación voluntaria mediante aportes del titular.', 'Atención ambulatoria, hospitalaria y de emergencia según el contrato y sus exclusiones.', 'https://www.gob.pe/194-tipos-de-seguros-en-el-seguro-social-de-salud-del-peru-essalud', 3, true),
  ('SEG-005', 'Rímac', 'Privado', 'Aseguradora con distintos planes de salud.', 'Los planes pueden incluir consultas y hospitalización. El alcance depende de la póliza.', 'https://www.rimac.com/salud/seguro-salud', 4, true),
  ('SEG-006', 'Pacífico', 'Privado', 'Aseguradora que ofrece planes individuales de salud.', 'Ofrece planes de atención médica y productos oncológicos. Revisar las condiciones de cada póliza.', 'https://www.pacifico.com.pe/seguros/salud', 4, true),
  ('SEG-007', 'MAPFRE', 'Privado', 'Aseguradora que ofrece productos de salud.', 'Las prestaciones médicas y exclusiones dependen del producto contratado.', 'https://www.mapfre.com.pe/seguros-de-salud/', 3, true),
  ('SEG-008', 'La Positiva', 'Privado', 'Aseguradora con planes individuales y oncológicos.', 'El alcance de las atenciones y la cobertura oncológica dependen del plan contratado.', 'https://www.lapositiva.com.pe/', 2, true),
  ('SEG-009', 'Sanitas EPS', 'EPS', 'Entidad Prestadora de Salud incluida en el directorio de SUSALUD.', 'Prestaciones sujetas al plan contratado. Consultar su detalle con la EPS.', 'https://www.gob.pe/institucion/susalud/pages/281-seguros-de-salud-del-peru', 2, true),
  ('SEG-010', 'SaludPol', 'Público institucional', 'Fondo de aseguramiento de la Policía Nacional del Perú.', 'Financia procedimientos, emergencias y otros servicios según las condiciones del fondo.', 'https://www.gob.pe/10266-prestaciones-que-financia-saludpol', 2, true),
  ('SEG-011', 'Sin seguro', 'Sin afiliación', 'Estado independiente de la simulación.', 'Sin afiliación simulada registrada.', 'https://www.gob.pe/institucion/susalud/pages/281-seguros-de-salud-del-peru', 10, false)
ON CONFLICT (code) DO NOTHING;

-- Mantener el nombre anterior y completar solo referencias inequívocas.
UPDATE siae_hra_apis.mock_profiles AS profile
SET payload = profile.payload || jsonb_build_object(
  'plan', jsonb_build_object('code', plan.code, 'name', plan.name, 'kind', plan.kind,
    'description', plan.description, 'coverage', plan.coverage, 'sourceUrl', plan.source_url)
)
FROM siae_hra_apis.insurance_catalog AS plan
WHERE profile.service = 'insurance' AND profile.available AND profile.deleted_at IS NULL
  AND NOT (profile.payload ? 'plan') AND plan.active
  AND (lower(profile.payload ->> 'insurer') = lower(plan.name)
    OR lower(profile.payload ->> 'insurer') = 'sanitas' AND plan.code = 'SEG-009');
