BEGIN;

CREATE TABLE IF NOT EXISTS public.auth_rate_limit_buckets (
  bucket_key CHAR(64) NOT NULL,
  window_started_at TIMESTAMPTZ NOT NULL,
  hit_count INTEGER NOT NULL CHECK (hit_count > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (bucket_key, window_started_at)
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limit_buckets_expires
  ON public.auth_rate_limit_buckets(expires_at);

ALTER TABLE public.auth_rate_limit_buckets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.auth_rate_limit_buckets FROM anon, authenticated;

COMMIT;
