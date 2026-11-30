BEGIN;

ALTER TABLE public.auth_otp_challenges
  ADD COLUMN IF NOT EXISTS verify_attempt_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.auth_otp_challenges
  DROP CONSTRAINT IF EXISTS auth_otp_challenges_verify_attempt_count_check;
ALTER TABLE public.auth_otp_challenges
  ADD CONSTRAINT auth_otp_challenges_verify_attempt_count_check
  CHECK (verify_attempt_count >= 0 AND verify_attempt_count <= 5);

COMMIT;
