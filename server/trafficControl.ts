import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

export function getClientIp(req: Request): string {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  const raw = forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
  return raw.replace(/[^a-zA-Z0-9.:_\-]/g, '').slice(0, 64) || 'unknown';
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Bounded in-memory fixed-window rate limiter.
 * Hard-caps bucket count to prevent memory growth under distributed IP churn.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  maxBuckets?: number;
  message?: string;
}) {
  const {
    windowMs,
    maxRequests,
    maxBuckets = 10_000,
    message = 'Too many requests. Please wait a moment and try again.',
  } = options;
  const buckets = new Map<string, RateBucket>();

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(30_000, Math.min(windowMs, 120_000)));
  sweepTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = getClientIp(req);
    const now = Date.now();
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && buckets.size >= maxBuckets) {
        // Evict the oldest entry (Map maintains insertion order)
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) {
          buckets.delete(oldestKey);
        }
      }
      bucket = { count: 1, resetAt: now + windowMs };
      buckets.set(key, bucket);
      next();
      return;
    }

    if (bucket.count >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: message, retryAfterSec });
      return;
    }

    bucket.count += 1;
    next();
  };
}

/**
 * Concurrency semaphore with a bounded FIFO wait queue.
 * Smoothly absorbs bursts without crashing the process with OOM or upstream overload.
 */
export function createConcurrencyGate(options: {
  maxConcurrent: number;
  maxQueue: number;
  queueTimeoutMs: number;
  busyMessage?: string;
}) {
  const {
    maxConcurrent,
    maxQueue,
    queueTimeoutMs,
    busyMessage = 'Server is handling peak traffic. Please retry in a few seconds.',
  } = options;

  let active = 0;
  const queue: Array<{
    resolve: (release: () => void) => void;
    reject: (err: Error) => void;
    timer: NodeJS.Timeout;
  }> = [];

  const release = () => {
    const next = queue.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve(release);
    } else {
      active = Math.max(0, active - 1);
    }
  };

  const acquire = (): Promise<() => void> => {
    if (active < maxConcurrent) {
      active += 1;
      return Promise.resolve(release);
    }
    if (queue.length >= maxQueue) {
      return Promise.reject(new Error(busyMessage));
    }
    return new Promise<() => void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = queue.findIndex((item) => item.timer === timer);
        if (idx !== -1) {
          queue.splice(idx, 1);
        }
        reject(new Error(busyMessage));
      }, queueTimeoutMs);
      queue.push({ resolve, reject, timer });
    });
  };

  const stats = () => ({ active, queued: queue.length, maxConcurrent, maxQueue });

  return { acquire, stats };
}

/**
 * Bounded in-memory TTL cache (LRU-ish via Map insertion order refresh).
 */
export function createTtlCache<V>(options: { ttlMs: number; maxEntries: number }) {
  const { ttlMs, maxEntries } = options;
  const cache = new Map<string, { value: V; expiresAt: number }>();

  const get = (key: string): V | undefined => {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      cache.delete(key);
      return undefined;
    }
    return entry.value;
  };

  const set = (key: string, value: V): void => {
    if (cache.has(key)) {
      cache.delete(key);
    } else if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  };

  const del = (key: string): void => {
    cache.delete(key);
  };

  return { get, set, del };
}

/**
 * Non-blocking, in-memory cached, mutex-serialized atomic JSON file store.
 * - Eliminates synchronous readFileSync/writeFileSync stalls under concurrent traffic.
 * - Prevents lost updates & torn writes by serializing mutations and using temp-file + rename.
 */
export function createAtomicJsonStore<T>(options: {
  dirPath: string;
  fileName: string;
  initialValue: () => T;
}) {
  const dirPath = path.resolve(options.dirPath);
  const filePath = path.resolve(dirPath, path.basename(options.fileName));
  if (!filePath.startsWith(dirPath + path.sep)) {
    throw new Error('Invalid atomic JSON store path.');
  }

  let cache: T | null = null;
  let loaded = false;
  let writeChain: Promise<unknown> = Promise.resolve();

  const ensureDir = async () => {
    await fs.promises.mkdir(dirPath, { recursive: true });
  };

  const ensureLoadedSync = (): T => {
    if (loaded && cache !== null) return cache;
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    if (!fs.existsSync(filePath)) {
      cache = options.initialValue();
      loaded = true;
      return cache;
    }
    try {
      cache = JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
    } catch {
      cache = options.initialValue();
    }
    loaded = true;
    return cache;
  };

  const persistAtomic = async (snapshot: T): Promise<void> => {
    await ensureDir();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random()
      .toString(36)
      .slice(2, 8)}.tmp`;
    const serialized = JSON.stringify(snapshot);
    await fs.promises.writeFile(tmpPath, serialized, 'utf8');
    await fs.promises.rename(tmpPath, filePath);
  };

  const getData = (): T => ensureLoadedSync();

  const mutate = <R>(updater: (data: T) => R | Promise<R>): Promise<R> => {
    const run = async (): Promise<R> => {
      const current = ensureLoadedSync();
      const result = await updater(current);
      await persistAtomic(current);
      return result;
    };

    const nextPromise = writeChain.then(run, run);
    // Keep the chain healthy even if an individual mutation rejects
    writeChain = nextPromise.then(
      () => undefined,
      () => undefined
    );
    return nextPromise;
  };

  const flush = async (): Promise<void> => {
    await writeChain;
  };

  return { getData, mutate, flush };
}

/**
 * Zero-dependency gzip compression middleware for JSON responses >= 1 KB.
 */
export function gzipJsonMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (!acceptEncoding.includes('gzip')) {
      next();
      return;
    }

    const originalJson = res.json.bind(res);
    res.json = (body: unknown): Response => {
      try {
        if (res.headersSent) {
          return originalJson(body);
        }
        const jsonString = JSON.stringify(body);
        if (jsonString === undefined || Buffer.byteLength(jsonString, 'utf8') < 1024) {
          return originalJson(body);
        }
        zlib.gzip(Buffer.from(jsonString, 'utf8'), (err, compressed) => {
          if (err || res.headersSent) {
            if (!res.headersSent) {
              res.setHeader('Content-Type', 'application/json; charset=utf-8');
              res.end(jsonString);
            }
            return;
          }
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', String(compressed.length));
          res.end(compressed);
        });
        return res;
      } catch {
        return originalJson(body);
      }
    };

    next();
  };
}
