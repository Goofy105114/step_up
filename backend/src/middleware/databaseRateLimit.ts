import { createHmac } from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { query } from '../db/pool';

interface DatabaseRateLimitOptions {
  windowMs: number;
  limit: number;
  keyPrefix: string;
  message: string;
}

/**
 * A PostgreSQL-backed fixed-window limiter shared by every backend instance.
 * Only a keyed digest is persisted; raw client IP addresses are not stored.
 */
export const databaseRateLimit = (options: DatabaseRateLimitOptions) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const secret = process.env.JWT_SECRET;
      if (!secret) throw new Error('JWT_SECRET is required for database rate limiting');
      const clientAddress = req.ip || req.socket.remoteAddress || 'unknown';
      const bucketKey = createHmac('sha256', secret)
        .update(options.keyPrefix + ':' + clientAddress)
        .digest('hex');
      const windowSeconds = Math.max(1, Math.floor(options.windowMs / 1000));
      const result = await query(
        `INSERT INTO public.auth_rate_limit_buckets
          (bucket_key, window_started_at, hit_count, expires_at)
         VALUES (
          $1,
          to_timestamp(floor(extract(epoch FROM NOW()) / $2::numeric) * $2::numeric),
          1,
          to_timestamp((floor(extract(epoch FROM NOW()) / $2::numeric) + 2) * $2::numeric)
         )
         ON CONFLICT (bucket_key, window_started_at)
         DO UPDATE SET hit_count = public.auth_rate_limit_buckets.hit_count + 1
         RETURNING hit_count`,
        [bucketKey, windowSeconds]
      );
      const hits = Number(result.rows[0]?.hit_count ?? 0);
      if (hits > options.limit) {
        res.status(429).json({ success: false, message: options.message });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
