import { open, readFile, readdir, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { skillCatalog, zipFiles } from './skill-catalog.mjs';
import { sourceMirror } from './timeagent-source.mjs';

const root = new URL('../../', import.meta.url);
const media = ['media/timeagent-demo.mp4', 'media/timeagent-demo-poster.jpg', 'media/timeagent-demo.zh.vtt'];
async function recordingFiles() {
  const entries = media.map(name => [name, 'src/timeagent-web/' + name]);
  const available = await Promise.all(entries.map(async ([, path]) => {
    try { return (await stat(new URL(path, root))).isFile(); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
  }));
  return available.every(Boolean) ? entries : [];
}
const fixed = {
  'evidence/agent.json': 'src/timeagent-web/evidence/agent.json',
  'shared/ical.mjs': 'node_modules/ical.js/dist/ical.min.js',
  'shared/ICAL-LICENSE.txt': 'node_modules/ical.js/LICENSE',
  'vendor/fullcalendar/index.global.min.js': 'node_modules/fullcalendar/index.global.min.js',
  'vendor/fullcalendar/zh-cn.global.min.js': 'node_modules/@fullcalendar/core/locales/zh-cn.global.min.js',
  'vendor/fullcalendar/LICENSE.txt': 'node_modules/fullcalendar/LICENSE.md',
  'vendor/fullcalendar/PREACT-LICENSE.txt': 'node_modules/preact/LICENSE',
  'server/planner.mjs': 'src/server/planner.mjs',
  'server/sha256.mjs': 'src/server/sha256.mjs',
  'guide/installation.md': 'docs/guides/installation.md',
  'guide/hosted.md': 'docs/guides/hosted.md',
  'guide/tools.md': 'docs/guides/tools.md',
  'guide/recording.md': 'docs/competition/recording.md',
  'course-import/index.html': 'src/qoder-demo/index.html',
  'course-import/demo.mjs': 'src/qoder-demo/demo.mjs',
  'course-import/demo.css': 'src/qoder-demo/demo.css',
  'course-import/examples/course-schedule.pdf': 'public/examples/course-schedule.pdf',
};
for (const name of ['academic-course', 'calendar-date', 'intake-layout', 'intake-parse', 'schedule', 'sha256']) {
  fixed[`course-import/lib/${name}.mjs`] = `src/server/${name}.mjs`;
}
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs'])
  fixed[`course-import/vendor/pdf/${name}`] = `node_modules/pdfjs-dist/legacy/build/${name}`;
fixed['course-import/vendor/pdf/LICENSE'] = 'node_modules/pdfjs-dist/LICENSE';

async function filesIn(dir) {
  const entries = await readdir(new URL(dir + '/', root), { withFileTypes: true });
  const groups = await Promise.all(
    entries.map(async (entry) => {
      if (entry.name === 'local-install.json') return [];
      const path = dir + '/' + entry.name;
      // Include only the published recording assets, including in the source ZIP and Git mirror.
      if (path === 'src/timeagent-web/media' || path === '.agents/skills/timeskill/resources/runtime') return [];
      if (entry.isFile()) return [path];
      return entry.isDirectory() ? filesIn(path) : [];
    }),
  );
  return groups.flat();
}

const directories = [
  ['src/timeagent-web/', ''],
  ['src/shared/', 'shared/'],
  ...['cmaps', 'standard_fonts', 'wasm'].map((name) => [
    `node_modules/pdfjs-dist/${name}/`,
    `course-import/vendor/pdf/${name}/`,
  ]),
];

export async function siteManifest() {
  const mapped = new Map();
  for (const [dir, prefix] of directories) {
    for (const path of await filesIn(dir.slice(0, -1))) mapped.set(prefix + path.slice(dir.length), path);
  }
  return new Map([...mapped, ...Object.entries(fixed), ...await recordingFiles()]);
}

const sourceDirectories = ['src', 'scripts', 'public', 'docs', 'test', ...['lifepilot-setup', ...skillCatalog.map(skill => skill.id)].map(name => '.agents/skills/' + name)];
async function releaseSources() {
  const names = [
    'package.json',
    'package-lock.json',
    'README.md',
    'Dockerfile',
    '.dockerignore',
    '.gitignore',
    '.env.example',
    ...(await recordingFiles()).map(([, path]) => path),
    ...(await Promise.all(sourceDirectories.map(filesIn))).flat(),
  ];
  return Promise.all(names.sort().map(async (path) => [path, await readFile(new URL(path, root))]));
}

export async function archiveDownload(name) {
  if (name === 'downloads/timeskill.zip' || name === 'downloads/timeagent-skill.zip') {
    const sources = await releaseSources();
    const prefix = '.agents/skills/timeskill/';
    const folder = name === 'downloads/timeskill.zip' ? 'timeskill' : 'timeagent';
    const skill = sources.filter(([path]) => path.startsWith(prefix))
      .map(([path, bytes]) => {
        const relative = path.slice(prefix.length);
        if (folder === 'timeagent' && relative === 'SKILL.md')
          bytes = Buffer.from(bytes.toString('utf8').replace(/^name: timeskill$/m, 'name: timeagent'));
        return [folder + '/' + relative, bytes];
      });
    const runtime = sources.map(([path, bytes]) => [folder + '/resources/runtime/' + path, bytes]);
    return zipFiles([...skill, ...runtime]);
  }
  if (name === 'downloads/timeskill-source.zip' || name === 'downloads/timeagent-source.zip') return zipFiles(await releaseSources());
  throw new Error('未知的 TimeSkill 下载包。');
}

export async function releaseMirror() {
  return sourceMirror(await releaseSources());
}

export const downloads = ['downloads/timeskill.zip', 'downloads/timeskill-source.zip', 'downloads/timeagent-skill.zip', 'downloads/timeagent-source.zip'];
export function siteHtml(bytes, mode, repository = process.env.TIMEAGENT_REPOSITORY_URL, assets, runtime = false) {
  let html = bytes.toString();
  if (runtime && html.includes('name="timeagent-mode"'))
    html = html.replace('</head>', '<meta name="timeagent-runtime" content="node"></head>');
  if (assets?.has(media[0]) && html.includes('name="timeagent-mode"'))
    html = html.replace('</head>', '<meta name="timeagent-recording" content="available"></head>');
  if (mode === 'personal')
    html = html.replace('name="timeagent-mode" content="sandbox"', 'name="timeagent-mode" content="personal"');
  if (repository) {
    const url = new URL(repository);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw new Error('TIMEAGENT_REPOSITORY_URL 需要公开仓库的 HTTPS 地址。');
    const value = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    html = html.replace('</head>', `<meta name="timeagent-repository" content="${value}"></head>`);
  }
  return html;
}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.vtt': 'text/vtt; charset=utf-8',
  '.ics': 'text/calendar; charset=utf-8',
  '.wasm': 'application/wasm',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.zip': 'application/zip',
};

async function serveVideo(req, res, path) {
  const file = await open(new URL(path, root));
  try {
    const { size, mtime } = await file.stat();
    const modified = mtime.toUTCString();
    const headers = {
      'Content-Type': types['.mp4'], 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'Last-Modified': modified,
    };
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.range;
    // Seeking needs a single range. Unsupported units and multipart requests receive the full representation.
    const match = range?.trim().match(/^bytes=(\d*)-(\d*)$/i);
    if (req.method === 'GET' && match && (!req.headers['if-range'] || req.headers['if-range'] === modified)) {
      start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        res.writeHead(416, { ...headers, 'Content-Range': 'bytes */' + size, 'Content-Length': 0 });
        res.end();
        return;
      }
      status = 206;
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    }
    res.writeHead(status, { ...headers, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD' || !size) return res.end();
    try {
      await pipeline(file.createReadStream({ start, end, autoClose: false }), res);
    } catch (error) {
      // A video player can cancel one range as soon as the viewer seeks to another.
      if (!res.destroyed || (error.code !== 'ERR_STREAM_PREMATURE_CLOSE' && error.code !== 'ECONNRESET')) throw error;
    }
  } finally {
    await file.close();
  }
}

let manifest, mirror;
export async function serveTimeAgentAsset(req, res, path, mode, {temporary = false} = {}) {
  if (!['HEAD', 'GET'].includes(req.method) || path.startsWith('/api/') || path.startsWith('/classic')) return false;
  let key = path.slice(1);
  if (!key || key.endsWith('/')) key += 'index.html';
  if (key === 'source/tree.json' || key.startsWith('source.git/')) {
    mirror ??= releaseMirror().catch((error) => {
      mirror = undefined;
      throw error;
    });
    const bytes = (await mirror).get(key);
    if (!bytes) return false;
    res.writeHead(200, {
      'Content-Type': key.endsWith('.json') ? 'application/json' : 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : bytes);
    return true;
  }
  manifest ??= siteManifest().catch((error) => {
    manifest = undefined;
    throw error;
  });
  const assets = await manifest;
  if (!assets.has(media[0]) && (key === 'index.html' || media.includes(key))) {
    for (const [name, file] of await recordingFiles()) assets.set(name, file);
  }
  const source = assets.get(key);
  if (!source && !downloads.includes(key)) return false;
  let bytes;
  try {
    if (source && key.endsWith('.mp4')) {
      await serveVideo(req, res, source);
      return true;
    }
    bytes = source ? await readFile(new URL(source, root)) : await archiveDownload(key);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : '此资源尚未发布。');
    return true;
  }
  if (key.endsWith('.html')) bytes = siteHtml(bytes, mode, undefined, assets, true);
  if (key === 'index.html' && res.hasHeader('Content-Security-Policy')) {
    const policy = res.getHeader('Content-Security-Policy');
    res.setHeader('Content-Security-Policy', policy + "; connect-src 'self' https://api.open-meteo.com https://geocoding-api.open-meteo.com");
  }
  if (temporary && key === 'index.html')
    bytes = bytes.replace('</head>', '<meta name="timeagent-access" content="temporary"></head>');
  res.writeHead(200, {
    'Content-Type': types[extname(key)] ?? 'application/octet-stream',
    'Cache-Control': 'no-cache',
    ...(downloads.includes(key) && { 'Content-Disposition': `attachment; filename="${key.split('/').pop()}"` }),
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
  return true;
}
