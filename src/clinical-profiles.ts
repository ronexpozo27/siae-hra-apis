import { randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Candidate, MockService } from './mock-profiles';

const insurers = ['SIS', 'EsSalud', 'MAPFRE', 'Pacífico', 'Rímac', 'La Positiva', 'Sanitas'];
const attentionTypes = ['Evaluación simulada', 'Control simulado', 'Seguimiento simulado'];
const exams = ['Hemograma simulado', 'Panel simulado de laboratorio'];
const studies = ['Radiografía simulada', 'Ecografía simulada'];
const labResults = ['Resultado ficticio A', 'Resultado ficticio B'];
const imageReports = ['Informe ficticio A', 'Informe ficticio B'];

function pastDate(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

export async function generateClinicalProfile(service: MockService, client: PoolClient): Promise<Candidate> {
  if (service === 'hc') {
    const { rows: [template] } = await client.query<{ payload: Extract<Candidate, { available: true }>['data'] }>(
      'SELECT payload FROM siae_hra_apis.clinical_history_templates ORDER BY random() LIMIT 1',
    );
    if (!template) throw new Error('Catálogo de historiales sintéticos vacío.');
    return { available: true, data: template.payload };
  }
  if (randomInt(2) === 0) return { available: false, data: null };
  if (service === 'insurance') {
    return { available: true, data: { insurer: insurers[randomInt(insurers.length)] } };
  }

  const recentOffset = randomInt(1, 180);
  if (service === 'lab') {
    return { available: true, data: { results: [{
      date: pastDate(recentOffset),
      exam: exams[randomInt(exams.length)],
      result: labResults[randomInt(labResults.length)],
      status: 'disponible',
    }] } };
  }
  if (service === 'img') {
    return { available: true, data: { reports: [{
      date: pastDate(recentOffset),
      study: studies[randomInt(studies.length)],
      report: imageReports[randomInt(imageReports.length)],
    }] } };
  }
  throw new Error('Servicio simulado inválido.');
}

export function objectBody(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    && value <= new Date().toISOString().slice(0, 10);
}

export function parseProfile(service: MockService, body: Record<string, unknown>): Candidate | undefined {
  const { available, data } = body;
  if (available === false && (data === null || data === undefined)) {
    return { available: false, data: null };
  }
  if (available !== true || !objectBody(data) || Object.keys(data).length !== 1) return;

  if (service === 'insurance') {
    if (typeof data.insurer !== 'string' || (!insurers.includes(data.insurer) && data.insurer !== 'Otra')) return;
    return { available: true, data: { insurer: data.insurer } };
  }

  if (service === 'lab') {
    if (!Array.isArray(data.results) || data.results.length < 1 || data.results.length > 20) return;
    const results = [];
    for (const entry of data.results) {
      if (!objectBody(entry) || Object.keys(entry).length !== 4 || !validDate(entry.date)
        || typeof entry.exam !== 'string' || !exams.includes(entry.exam)
        || typeof entry.result !== 'string' || !labResults.includes(entry.result)
        || entry.status !== 'disponible') return;
      results.push({ date: entry.date, exam: entry.exam, result: entry.result, status: entry.status });
    }
    return { available: true, data: { results } };
  }

  if (service === 'img') {
    if (!Array.isArray(data.reports) || data.reports.length < 1 || data.reports.length > 20) return;
    const reports = [];
    for (const entry of data.reports) {
      if (!objectBody(entry) || Object.keys(entry).length !== 3 || !validDate(entry.date)
        || typeof entry.study !== 'string' || !studies.includes(entry.study)
        || typeof entry.report !== 'string' || !imageReports.includes(entry.report)) return;
      reports.push({ date: entry.date, study: entry.study, report: entry.report });
    }
    return { available: true, data: { reports } };
  }

  if (!Array.isArray(data.attentions) || data.attentions.length < 1 || data.attentions.length > 20) return;
  const attentions = [];
  for (const entry of data.attentions) {
    if (!objectBody(entry) || Object.keys(entry).length !== 2 || !validDate(entry.date)
      || typeof entry.type !== 'string' || !attentionTypes.includes(entry.type)) return;
    attentions.push({ date: entry.date, type: entry.type });
  }
  return { available: true, data: { attentions } };
}
