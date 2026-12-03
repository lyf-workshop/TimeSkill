import { createHash } from 'node:crypto';
import { RequestError } from './workspace.mjs';
import { extractIntakeSource, intakeLimits } from './intake-source.mjs';
import { inferIntake } from './intake-parse.mjs';
import { improveIntakeWithModel } from './intake-model.mjs';

export { intakeLimits };

export async function parseIntake(input, { env = process.env, now = new Date(), timeZone = 'America/Chicago' } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new RequestError('导入参数必须是对象。');
  const { kind = 'auto', file, text } = input;
  if (!['auto', 'schedule', 'notice'].includes(kind)) throw new RequestError('请选择自动识别、课表或通知。');
  if (text !== undefined && typeof text !== 'string') throw new RequestError('导入文字格式不正确。');
  const extracted = await extractIntakeSource({ text, file });
  const local = inferIntake(extracted.text, kind, { matrix: extracted.matrix, now, timeZone });
  const interpreted = await improveIntakeWithModel({ source: extracted.text, parsed: local, env, now, timeZone });
  const parsed = interpreted || local;
  const confidence = Math.min(parsed.confidence, extracted.source.ocrConfidence ?? 1);
  return {
    ...parsed,
    source: { ...extracted.source, interpretation: interpreted ? 'model' : 'rules' },
    text: extracted.text,
    textDigest: createHash('sha256').update(extracted.text.normalize('NFKC')).digest('hex'),
    confidence: Math.round(confidence * 100) / 100,
    ambiguities: [...parsed.ambiguities, ...extracted.warnings],
    reviewRequired: true,
  };
}
