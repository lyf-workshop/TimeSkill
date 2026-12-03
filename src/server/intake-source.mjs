import { copyFile, mkdtemp, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RequestError } from './workspace.mjs';
import { pdfRows, textOf, tsvRows } from './intake-layout.mjs';

export const intakeLimits = {
  maxFileBytes: 8 * 1024 * 1024,
  maxTextChars: 60_000,
  maxPdfPages: 20,
  maxOcrPages: 5,
  maxImagePixels: 24_000_000,
};

const pdfPackage = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json'))).replaceAll('\\', '/');
const trainedLanguages = ['eng', 'chi_sim'];
let ocrQueue = Promise.resolve();
let waitingForOcr = 0;

function fileData(file) {
  if (!file || typeof file !== 'object' || Array.isArray(file) || typeof file.dataBase64 !== 'string') {
    throw new RequestError('请提供 PDF 或图片文件。');
  }
  const data = file.dataBase64;
  if (!data.length || data.length > Math.ceil(intakeLimits.maxFileBytes / 3) * 4) {
    throw new RequestError('单个文件最大支持 8 MiB。', 413);
  }
  if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new RequestError('文件编码无效。');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > intakeLimits.maxFileBytes) throw new RequestError('单个文件最大支持 8 MiB。', 413);
  const prefix = bytes.subarray(0, 1024);
  const mimeType = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 ? 'image/jpeg'
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
    : prefix.includes('%PDF-') ? 'application/pdf' : undefined;
  if (!mimeType) throw new RequestError('文件格式未识别。请选择 PDF、PNG、JPEG 或 WebP。', 415);
  const declared = typeof file.mimeType === 'string' ? file.mimeType.toLowerCase() : '';
  if (declared && !['application/octet-stream', mimeType, ...(mimeType === 'image/jpeg' ? ['image/jpg'] : [])].includes(declared)) {
    throw new RequestError('文件类型与实际内容不一致。', 415);
  }
  const name = (typeof file.name === 'string' ? file.name.split(/[\\/]/).at(-1) : '').slice(0, 180) || '上传文件';
  return { bytes, type: mimeType === 'application/pdf' ? 'pdf' : 'image', name };
}

async function runOcr(buffers) {
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const folder = await mkdtemp(join(tmpdir(), 'lifepilot-ocr-'));
  const filenames = trainedLanguages.map(code => `${code}.traineddata.gz`);
  let worker;
  let timer;
  try {
    await Promise.all(trainedLanguages.map((code, index) => {
      const packageDir = dirname(fileURLToPath(import.meta.resolve(`@tesseract.js-data/${code}`)));
      return copyFile(join(packageDir, '4.0.0_best_int', filenames[index]), join(folder, filenames[index]));
    }));
    const failure = Promise.withResolvers();
    worker = await Promise.race([
      createWorker(trainedLanguages, OEM.LSTM_ONLY, { langPath: folder, cacheMethod: 'none', errorHandler: failure.reject }),
      failure.promise,
    ]);
    const job = (async () => {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1', user_defined_dpi: '180' });
      const pages = [];
      for (const buffer of buffers) {
        const { data } = await worker.recognize(buffer, { rotateAuto: true }, { text: true, tsv: true });
        const rows = tsvRows(data.tsv);
        pages.push({ text: textOf(rows) || data.text?.trim() || '', rows, confidence: Number(data.confidence) / 100 });
      }
      return pages;
    })();
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('OCR timeout')), 45_000); });
    return await Promise.race([job, timeout]);
  } finally {
    clearTimeout(timer);
    await worker?.terminate().catch(() => {});
    await Promise.all(filenames.map(name => unlink(join(folder, name)).catch(() => {})));
    await rmdir(folder).catch(() => {});
  }
}

async function queuedOcr(buffers) {
  if (!buffers.length) return [];
  if (waitingForOcr >= 3) throw new RequestError('有多个文件正在排队识别，请稍后再试。', 429);
  waitingForOcr += 1;
  const work = ocrQueue.then(() => runOcr(buffers));
  ocrQueue = work.catch(() => {});
  try { return await work; }
  catch { throw new RequestError('未能完成本地 OCR。请尝试更清晰、页数更少的文件。', 422); }
  finally { waitingForOcr -= 1; }
}

async function prepareImage(bytes) {
  try {
    const { imageSize } = await import('image-size');
    const { width, height } = imageSize(bytes);
    if (!width || !height || width * height > intakeLimits.maxImagePixels) {
      throw new RequestError('图片最大支持 2400 万像素。', 413);
    }
    const { createCanvas, loadImage } = await import('@napi-rs/canvas');
    const image = await loadImage(bytes);
    const scale = Math.min(1, 2600 / Math.max(image.width, image.height));
    const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toBuffer('image/png');
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('图片无法读取，请重新上传清晰的 PNG、JPEG 或 WebP。', 422);
  }
}

async function renderPdfPage(page) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const unit = page.getViewport({ scale: 1 });
  const scale = Math.min(3, 2300 / Math.max(unit.width, unit.height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const canvasContext = canvas.getContext('2d');
  await page.render({ canvas, canvasContext, viewport, background: '#fff' }).promise;
  return canvas.toBuffer('image/png');
}

async function pdfFile(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const operation = getDocument({
    data: new Uint8Array(bytes), isEvalSupported: false, useWasm: true, useWorkerFetch: false,
    cMapUrl: `${pdfPackage}/cmaps/`, cMapPacked: true,
    standardFontDataUrl: `${pdfPackage}/standard_fonts/`,
    wasmUrl: `${pdfPackage}/wasm/`,
    maxImageSize: intakeLimits.maxImagePixels,
  });
  const pages = [];
  const scan = [];
  const warnings = [];
  let count;
  try {
    const pdf = await operation.promise;
    count = pdf.numPages;
    if (count > intakeLimits.maxPdfPages) throw new RequestError('PDF 最大支持 20 页，请分段上传。', 413);
    for (let index = 1; index <= count; index += 1) {
      const page = await pdf.getPage(index);
      try {
        const { items } = await page.getTextContent();
        const rows = pdfRows(items);
        const text = textOf(rows);
        const requiresOcr = (text.match(/[\p{L}\p{N}]/gu) || []).length < 12;
        pages.push({ text, rows });
        if (requiresOcr && scan.length < intakeLimits.maxOcrPages) scan.push({ index: index - 1, image: await renderPdfPage(page) });
        else if (requiresOcr) warnings.push({ field: 'file', message: `第 ${index} 页缺少文字层，已达到每文件 5 页 OCR 上限。` });
      } finally { page.cleanup(); }
    }
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('PDF 无法读取或受密码保护。请上传未加密的 PDF。', 422);
  } finally { await operation.destroy().catch(() => {}); }
  const recognized = await queuedOcr(scan.map(page => page.image));
  for (const [index, page] of scan.entries()) {
    if (recognized[index].text) pages[page.index] = recognized[index];
  }
  const readFromText = pages.length > scan.length;
  const method = scan.length ? (readFromText ? 'pdf-mixed' : 'ocr') : 'pdf-text';
  return { pages, method, count, warnings };
}

export async function extractIntakeSource({ text, file }) {
  const notes = typeof text === 'string' ? text.trim() : '';
  if (notes.length > intakeLimits.maxTextChars) throw new RequestError('单次最多导入 60000 字符。', 413);
  if (!file) {
    if (!notes) throw new RequestError('请输入群通知或课表文字，也可以上传文件。');
    return { text: notes, matrix: [], source: { type: 'text', method: 'text' }, warnings: [] };
  }
  const { bytes, name, type } = fileData(file);
  let extracted;
  if (type === 'pdf') extracted = await pdfFile(bytes);
  else {
    const [page] = await queuedOcr([await prepareImage(bytes)]);
    extracted = { pages: [page], method: 'ocr', count: 1, warnings: [] };
  }
  const pageText = extracted.pages.map(page => page.text).filter(Boolean);
  const fullText = [...pageText, ...(notes ? [notes] : [])].join('\n\n').trim();
  if (!fullText) throw new RequestError('没有读出可用文字，请尝试更清晰的页面或补充原文。', 422);
  const warnings = [...extracted.warnings];
  if (!pageText.length) warnings.push({ field: 'file', message: '没有从上传文件识别出正文，候选信息来自补充文字。' });
  if (fullText.length > intakeLimits.maxTextChars) warnings.push({ field: 'file', message: '可读取内容已超过 60000 字符，只显示前段，请分批导入。' });
  const observed = extracted.pages.map(page => page.confidence).filter(Number.isFinite);
  const ocrConfidence = observed.length ? observed.reduce((sum, value) => sum + value, 0) / observed.length : undefined;
  if (ocrConfidence !== undefined && ocrConfidence < 0.7) {
    warnings.push({ field: 'file', message: '部分 OCR 文字的识别置信度较低，请逐项与原图核对。' });
  }
  return { text: fullText.slice(0, intakeLimits.maxTextChars), matrix: extracted.pages.map(page => page.rows),
    source: { type, name, method: extracted.method, pages: extracted.count, ...(ocrConfidence !== undefined && { ocrConfidence }) }, warnings };
}
