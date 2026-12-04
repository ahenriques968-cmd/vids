import crypto from 'node:crypto';
import express from 'express';
import { ListObjectsV2Command, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { posterFileName } from './catalog-performance.js';

export const THUMBNAIL_SECOND = 3;
const fail = (status, message) => Object.assign(new Error(message), { status });
export const thumbnailSource = row => posterFileName({ ...row, poster_at: THUMBNAIL_SECOND }).slice(0, -4);
const objectPattern = /^thumbnails\/([a-f0-9]{24})-(\d{13})-([a-f0-9]{16})\.jpg$/;

function validateJpeg(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 100 || bytes.length > 512 * 1024
    || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
    throw fail(400, 'Envie uma thumbnail JPEG válida de até 512 KB.');
  }
  let dimensions;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      dimensions = { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
      break;
    }
    offset += 2 + length;
  }
  if (dimensions?.width !== 480 || dimensions?.height !== 270) throw fail(400, 'A thumbnail deve ter 480 × 270 pixels.');
}

export function createWasabiThumbnailStore({ storage, sign = getSignedUrl, now = Date.now, logger = console }) {
  let entries = new Map(), pending, expiresAt = 0, generation = 0;
  async function signedEntry(client, bucket, key, date) {
    const old = entries.get(key.match(objectPattern)[1]);
    if (old?.key === key && old.expires > now() + 300_000) return old;
    const url = await sign(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
    return { key, url, date, expires: now() + 3600_000 };
  }
  return {
    urlFor(row) {
      const entry = entries.get(thumbnailSource(row));
      return entry && entry.expires > now() + 60_000 ? entry.url : '';
    },
    refresh() {
      if (now() < expiresAt) return Promise.resolve();
      if (pending) return pending;
      const current = generation;
      const request = (async () => {
        let client;
        try {
          const storageInfo = await storage(); client = storageInfo.client;
          if (!client || !storageInfo.cfg.signingReady) { expiresAt = now() + 30_000; return; }
          const latest = new Map();
          let token;
          do {
            const page = await client.send(new ListObjectsV2Command({ Bucket: storageInfo.cfg.bucket, Prefix: 'thumbnails/',
              ...(token ? { ContinuationToken: token } : {}) }), { abortSignal: AbortSignal.timeout(5000) });
            for (const object of page.Contents || []) {
              const match = objectPattern.exec(object.Key || '');
              if (!match || !object.Size) continue;
              const date = Number(match[2]);
              if (!latest.has(match[1]) || date > latest.get(match[1]).date) latest.set(match[1], { key: object.Key, date });
            }
            token = page.IsTruncated ? page.NextContinuationToken : null;
          } while (token);
          const next = new Map(await Promise.all([...latest].map(async ([source, entry]) =>
            [source, await signedEntry(client, storageInfo.cfg.bucket, entry.key, entry.date)])));
          if (current === generation) entries = next;
          expiresAt = now() + 120_000;
        } catch (error) {
          expiresAt = now() + 30_000;
          logger.warn('Thumbnail index unavailable:', error.name || 'Error');
        } finally { client?.destroy(); }
      })().finally(() => { if (pending === request) pending = null; });
      pending = request;
      return request;
    },
    async save(row, source, bytes) {
      if (source !== thumbnailSource(row)) throw fail(409, 'O vídeo mudou. Atualize a lista e gere novamente a thumbnail.');
      if (!row.video_file_id && !row.public_video_url && !row.video_sources?.some(item => item.source_file_id)) {
        throw fail(400, 'Este vídeo ainda não tem um ficheiro associado.');
      }
      validateJpeg(bytes);
      const { cfg, client } = await storage();
      if (!client || !cfg.signingReady) throw fail(503, 'Wasabi não configurado para guardar thumbnails.');
      try {
        const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
        const key = `thumbnails/${source}-${now()}-${hash}.jpg`;
        await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: bytes, ContentType: 'image/jpeg',
          CacheControl: 'public, max-age=31536000, immutable', Metadata: { 'video-id': String(row.id), 'requested-frame-seconds': '3', 'source-hash': source } }),
        { abortSignal: AbortSignal.timeout(15000) });
        const entry = await signedEntry(client, cfg.bucket, key, now());
        generation++; expiresAt = 0; entries.set(source, entry);
        return { key, poster_url: entry.url };
      } finally { client.destroy(); }
    },
  };
}

export function registerThumbnailRoutes(app, { requireAdmin, fetchVideo, store, enrich, invalidate }) {
  app.post('/api/admin/videos/:id/thumbnail', requireAdmin, express.raw({ type: 'image/jpeg', limit: '512kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!req.is('image/jpeg')) throw fail(415, 'Use uma imagem JPEG.');
      const { data: row, error } = await fetchVideo(req.params.id);
      if (error) throw fail(502, 'Não foi possível carregar o vídeo.');
      if (!row) throw fail(404, 'Vídeo não encontrado.');
      const saved = await store.save(row, req.query.source, req.body);
      invalidate();
      res.json({ ok: true, video: enrich(row), key: saved.key });
    } catch (error) {
      res.status(error.status || 502).json({ error: error.status ? error.message : 'Não foi possível guardar a thumbnail no Wasabi.' });
    }
  });
}
