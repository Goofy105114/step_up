BEGIN;

ALTER TABLE public.auth_otp_challenges
  ADD COLUMN IF NOT EXISTS resend_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.auth_otp_challenges
  ADD COLUMN IF NOT EXISTS last_resent_at TIMESTAMPTZ;

ALTER TABLE public.auth_otp_challenges
  DROP CONSTRAINT IF EXISTS auth_otp_challenges_resend_count_check;
ALTER TABLE public.auth_otp_challenges
  ADD CONSTRAINT auth_otp_challenges_resend_count_check
  CHECK (resend_count >= 0 AND resend_count <= 3);

COMMIT;
