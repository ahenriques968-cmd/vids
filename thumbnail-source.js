import { pipeline } from 'node:stream/promises';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { thumbnailSource } from './wasabi-thumbnails.js';

const fail = (status, message) => Object.assign(new Error(message), { status, isThumbnailError: true });
function validRange(value) {
  if (!value) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) throw fail(416, 'Intervalo do vídeo inválido.');
  const start = match[1] ? Number(match[1]) : null, end = match[2] ? Number(match[2]) : null;
  if ((start !== null && !Number.isSafeInteger(start)) || (end !== null && !Number.isSafeInteger(end))
    || (start !== null && end !== null && end < start) || (start === null && end === 0)) throw fail(416, 'Intervalo do vídeo inválido.');
  return value;
}
function contentType(result, key) {
  if (/^video\/[a-z0-9.+-]+$/i.test(result.ContentType || '')) return result.ContentType;
  return /\.webm$/i.test(key) ? 'video/webm' : /\.mov$/i.test(key) ? 'video/quicktime' : 'video/mp4';
}
function sourceError(error, timedOut) {
  if (timedOut || error.name === 'TimeoutError') return fail(504, 'O Wasabi demorou a responder. Tente novamente.');
  if (error.isThumbnailError) return error;
  const status = error.$metadata?.httpStatusCode;
  if (status === 404 || ['NoSuchKey', 'NotFound'].includes(error.name)) return fail(404, 'Ficheiro do vídeo não encontrado no Wasabi.');
  if (status === 403 || error.name === 'AccessDenied') return fail(502, 'O Wasabi recusou a leitura deste vídeo. Verifique as permissões do ficheiro.');
  if (status === 416 || error.name === 'InvalidRange') return fail(416, 'Intervalo indisponível neste vídeo.');
  return fail(502, 'Não foi possível ler o vídeo do Wasabi.');
}

function registeredKey(row, cfg) {
  const publicUrl = String(row.public_video_url || '').trim();
  if (/^https?:\/\//i.test(publicUrl)) {
    const url = new URL(publicUrl), endpoint = new URL(cfg.endpoint);
    if (url.username || url.password) throw fail(400, 'Endereço público do vídeo inválido.');
    const prefix = endpoint.pathname.replace(/\/$/, '') + '/' + cfg.bucket + '/';
    let key = '';
    if (url.hostname === endpoint.hostname && url.port === endpoint.port && url.pathname.startsWith(prefix)) {
      key = url.pathname.slice(prefix.length);
    } else if (url.hostname === cfg.bucket + '.' + endpoint.hostname && url.port === endpoint.port) {
      key = url.pathname.slice(1);
    } else {
      return null;
    }
    try { key = decodeURIComponent(key); } catch { throw fail(400, 'Endereço público do vídeo inválido.'); }
    if (!key) throw fail(404, 'Este vídeo ainda não tem um ficheiro associado.');
    return key;
  }
  const sources = [...(row.video_sources || [])].sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
  const key = String(row.video_file_id || sources[0]?.source_file_id || '').trim();
  if (!key) throw fail(404, 'Este vídeo ainda não tem um ficheiro associado.');
  return key;
}

// Authenticate before reading the registered source. Client-supplied URLs or
// object keys are never forwarded to storage; Wasabi URLs use fresh server auth.
export function registerThumbnailSourceRoute(app, { requireAdmin, fetchVideo, storage, timeoutMs = 30000 }) {
  app.get('/api/admin/videos/:id/thumbnail-source', requireAdmin, async (req, res) => {
    res.set({ 'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
    let client, body, timedOut = false, disconnected = false;
    const controller = new AbortController();
    const disconnect = () => { if (!res.writableEnded) { disconnected = true; controller.abort(); } };
    res.once('close', disconnect);
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const range = validRange(req.get('range'));
      const { data: row, error } = await fetchVideo(req.params.id);
      if (error) throw fail(502, 'Não foi possível carregar o vídeo.');
      if (!row) throw fail(404, 'Vídeo não encontrado.');
      if (req.query.source !== thumbnailSource(row)) throw fail(409, 'O vídeo mudou. Atualize a lista e tente novamente.');
      const info = await storage(); client = info.client;
      if (!client || !info.cfg.signingReady) throw fail(503, 'Wasabi não configurado para ler o vídeo.');
      const key = registeredKey(row, info.cfg);
      const probe = req.query.probe === '1' || req.method === 'HEAD';
      if (key === null) {
        if (req.query.probe === '1' && req.method === 'GET') return res.json({ ok: true, external: true });
        throw fail(400, 'Esta fonte pública externa não pode ser lida pelo proxy do Wasabi.');
      }
      const input = { Bucket: info.cfg.bucket, Key: key, ...(!probe && range ? { Range: range } : {}) };
      const result = await client.send(probe ? new HeadObjectCommand(input) : new GetObjectCommand(input), { abortSignal: controller.signal });
      if (probe && req.method !== 'HEAD') return res.json({ ok: true });
      res.set({ 'Content-Type': contentType(result, key), 'Accept-Ranges': 'bytes' });
      if (Number.isSafeInteger(result.ContentLength)) res.set('Content-Length', String(result.ContentLength));
      if (result.ContentRange) res.status(206).set('Content-Range', result.ContentRange);
      if (req.method === 'HEAD') return res.end();
      body = result.Body;
      if (!body || typeof body.pipe !== 'function') throw fail(502, 'O Wasabi não devolveu o vídeo.');
      await pipeline(body, res, { signal: controller.signal });
    } catch (error) {
      if (disconnected || res.destroyed) return;
      if (res.headersSent) return res.destroy();
      const problem = sourceError(error, timedOut);
      res.status(problem.status).type('json').send({ error: problem.message });
    } finally {
      clearTimeout(timer); res.off('close', disconnect);
      body?.destroy(); client?.destroy();
    }
  });
}
