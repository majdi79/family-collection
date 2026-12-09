-- ============================================================================
-- صندوق العائلة (Family Monthly Fund) — Incremental Security Hardening Patch
-- File Location: /supabase_security_patch.sql
-- Execute in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- Non-destructive & idempotent:
-- - Preserves ALL existing users, profiles, family_members, monthly_payments,
--   payment_attachments, activity_logs, fund_settings, and recovery records.
-- - Safe to run after supabase_setup.sql and/or supabase_admin_setup_migration.sql.
--
-- Security controls enforced by this patch:
--  1. Revokes client access to clear_must_change_password() to prevent bypass
--     of mandatory password changes (handled strictly via /api/account/change-password).
--  2. Restricts profile self-updates via column-level grants, hardened RLS,
--     and a BEFORE UPDATE trigger blocking unauthorized changes to phone,
--     linked_member_id, role, account_status, approval, and session fields.
--  3. Restricts 'member' role data access strictly to administrator-verified
--     linked_member_id (removes unverified phone-number matching fallback).
--  4. Enforces immediate JWT session revocation by validating JWT 'iat'
--     against profiles.sessions_revoked_at inside PostgreSQL RLS helpers.
--  5. Replaces the bootstrap lock with a lease-based atomic lock (TTL + token)
--     so interrupted serverless calls recover safely without permanently
--     wedging initialization, while completed setup stays permanently locked.
--  6. Hardens all SECURITY DEFINER functions (fixed search_path, least-privilege
--     REVOKE/GRANT) and tightens RLS policies across all tables and Storage.
--  7. Protects password recovery verification codes with salted SHA-256 hashes,
--     masked hints, expiry enforcement, and failed-attempt counters.
--  8. Enforces atomic database-level protection against deleting, demoting,
--     suspending, or deactivating the last active approved administrator.
--  9. Adds durable PostgreSQL rate limiting (api_rate_limits) for stateless
--     Vercel serverless functions.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. ENSURE REQUIRED SECURITY COLUMNS EXIST (NON-DESTRUCTIVE)
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS status_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS linked_member_id UUID REFERENCES public.family_members(id) ON DELETE SET NULL;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS sessions_revoked_at TIMESTAMPTZ;

-- Lease-based bootstrap state columns (handles interrupted serverless invocations)
CREATE TABLE IF NOT EXISTS public.system_bootstrap_state (
  id TEXT PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  initialized BOOLEAN NOT NULL DEFAULT FALSE,
  initialized_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  initialized_at TIMESTAMPTZ,
  lock_status TEXT NOT NULL DEFAULT 'open'
    CHECK (lock_status IN ('open', 'in_progress', 'completed')),
  lock_token UUID,
  lock_claimed_at TIMESTAMPTZ,
  lock_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.system_bootstrap_state
  ADD COLUMN IF NOT EXISTS lock_status TEXT NOT NULL DEFAULT 'open';
ALTER TABLE public.system_bootstrap_state
  ADD COLUMN IF NOT EXISTS lock_token UUID;
ALTER TABLE public.system_bootstrap_state
  ADD COLUMN IF NOT EXISTS lock_claimed_at TIMESTAMPTZ;
ALTER TABLE public.system_bootstrap_state
  ADD COLUMN IF NOT EXISTS lock_expires_at TIMESTAMPTZ;

ALTER TABLE public.system_bootstrap_state
  DROP CONSTRAINT IF EXISTS system_bootstrap_state_lock_status_check;
ALTER TABLE public.system_bootstrap_state
  ADD CONSTRAINT system_bootstrap_state_lock_status_check
  CHECK (lock_status IN ('open', 'in_progress', 'completed'));

INSERT INTO public.system_bootstrap_state (id, initialized, lock_status)
VALUES ('main', FALSE, 'open')
ON CONFLICT (id) DO NOTHING;

-- Reconcile bootstrap state safely without affecting existing admins:
-- - If an active approved admin already exists -> permanently mark completed.
-- - If NO active approved admin exists and an old lock wedged initialized=TRUE -> recover to open.
DO $$
DECLARE
  v_first_admin_id UUID;
BEGIN
  SELECT id INTO v_first_admin_id
  FROM public.profiles
  WHERE role = 'admin'
    AND account_status = 'approved'
    AND is_active = TRUE
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_first_admin_id IS NOT NULL THEN
    UPDATE public.system_bootstrap_state
    SET initialized = TRUE,
        lock_status = 'completed',
        initialized_by = COALESCE(initialized_by, v_first_admin_id),
        initialized_at = COALESCE(initialized_at, NOW()),
        lock_token = NULL,
        lock_claimed_at = NULL,
        lock_expires_at = NULL,
        updated_at = NOW()
    WHERE id = 'main';
  ELSE
    UPDATE public.system_bootstrap_state
    SET initialized = FALSE,
        lock_status = 'open',
        initialized_by = NULL,
        initialized_at = NULL,
        lock_token = NULL,
        lock_claimed_at = NULL,
        lock_expires_at = NULL,
        updated_at = NOW()
    WHERE id = 'main'
      AND (initialized = TRUE OR lock_status <> 'open');
  END IF;
END;
$$;

-- Hardened password_recovery_requests columns (salted SHA-256 hash + attempt tracking)
ALTER TABLE public.password_recovery_requests
  ADD COLUMN IF NOT EXISTS verification_code_hash TEXT;
ALTER TABLE public.password_recovery_requests
  ADD COLUMN IF NOT EXISTS verification_code_salt TEXT;
ALTER TABLE public.password_recovery_requests
  ADD COLUMN IF NOT EXISTS verification_code_hint TEXT NOT NULL DEFAULT '';
ALTER TABLE public.password_recovery_requests
  ADD COLUMN IF NOT EXISTS failed_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.password_recovery_requests
  ADD COLUMN IF NOT EXISTS max_attempts INTEGER NOT NULL DEFAULT 5;

ALTER TABLE public.password_recovery_requests
  ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '2 hours');

ALTER TABLE public.password_recovery_requests
  DROP CONSTRAINT IF EXISTS password_recovery_requests_failed_attempts_check;
ALTER TABLE public.password_recovery_requests
  ADD CONSTRAINT password_recovery_requests_failed_attempts_check
  CHECK (failed_attempts >= 0);

ALTER TABLE public.password_recovery_requests
  DROP CONSTRAINT IF EXISTS password_recovery_requests_max_attempts_check;
ALTER TABLE public.password_recovery_requests
  ADD CONSTRAINT password_recovery_requests_max_attempts_check
  CHECK (max_attempts BETWEEN 1 AND 20);

-- Non-destructively migrate any legacy plaintext verification_code rows to salted SHA-256 hashes
-- and replace stored plaintext with masked hints so zero plaintext codes remain in the DB.
DO $$
DECLARE
  rec RECORD;
  v_salt TEXT;
  v_norm TEXT;
  v_hash TEXT;
  v_hint TEXT;
BEGIN
  FOR rec IN
    SELECT id, verification_code
    FROM public.password_recovery_requests
    WHERE verification_code_hash IS NULL
  LOOP
    v_norm := upper(trim(COALESCE(rec.verification_code, '')));
    v_salt := encode(gen_random_bytes(16), 'hex');
    v_hash := encode(digest(v_salt || ':' || v_norm, 'sha256'), 'hex');
    IF char_length(v_norm) >= 4 THEN
      v_hint := 'FC-****-' || right(v_norm, 2);
    ELSE
      v_hint := 'FC-****';
    END IF;

    UPDATE public.password_recovery_requests
    SET verification_code_salt = v_salt,
        verification_code_hash = v_hash,
        verification_code_hint = v_hint,
        verification_code = v_hint
    WHERE id = rec.id;
  END LOOP;

  -- Mark already-expired pending recovery requests as expired
  UPDATE public.password_recovery_requests
  SET status = 'expired'
  WHERE status = 'pending'
    AND expires_at <= NOW();
END;
$$;

-- Durable rate-limiting table for stateless Vercel serverless functions (service_role ONLY)
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- 2. HARDEN HELPER FUNCTIONS (FIXED search_path + JWT REVOCATION + LINKED ACCESS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.normalize_bahrain_digits(p_phone TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_phone IS NULL OR trim(p_phone) = '' THEN ''
    WHEN length(regexp_replace(p_phone, '[^0-9]', '', 'g')) = 8
      THEN '973' || regexp_replace(p_phone, '[^0-9]', '', 'g')
    WHEN regexp_replace(p_phone, '[^0-9]', '', 'g') ~ '^00973[0-9]{8}$'
      THEN substr(regexp_replace(p_phone, '[^0-9]', '', 'g'), 3)
    WHEN regexp_replace(p_phone, '[^0-9]', '', 'g') ~ '^0[0-9]{8}$'
      THEN '973' || substr(regexp_replace(p_phone, '[^0-9]', '', 'g'), 2)
    ELSE regexp_replace(p_phone, '[^0-9]', '', 'g')
  END;
$$;

-- Validates that the caller's JWT was issued AFTER profiles.sessions_revoked_at.
-- Rejects any previously issued access token immediately upon session revocation.
CREATE OR REPLACE FUNCTION public.is_jwt_session_valid(p_revoked_at TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_iat_text TEXT;
  v_iat BIGINT;
  v_revoked_epoch BIGINT;
BEGIN
  IF p_revoked_at IS NULL THEN
    RETURN TRUE;
  END IF;

  v_iat_text := NULLIF(trim(COALESCE(auth.jwt() ->> 'iat', '')), '');
  IF v_iat_text IS NULL OR v_iat_text !~ '^[0-9]+$' THEN
    RETURN FALSE;
  END IF;

  v_iat := v_iat_text::BIGINT;
  v_revoked_epoch := CEIL(EXTRACT(EPOCH FROM p_revoked_at))::BIGINT;
  RETURN v_iat >= v_revoked_epoch;
END;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active = TRUE
    AND p.account_status = 'approved'
    AND p.must_change_password = FALSE
    AND public.is_jwt_session_valid(p.sessions_revoked_at)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active = TRUE
      AND p.account_status = 'approved'
      AND p.must_change_password = FALSE
      AND public.is_jwt_session_valid(p.sessions_revoked_at)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_approved_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_user();
$$;

CREATE OR REPLACE FUNCTION public.current_user_account_status()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.account_status
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND public.is_jwt_session_valid(p.sessions_revoked_at)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_any_role(allowed_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = ANY(allowed_roles), FALSE);
$$;

-- Member role access is STRICTLY restricted to administrator-verified linked_member_id.
-- Unverified phone matching is permanently removed to prevent lateral record access.
CREATE OR REPLACE FUNCTION public.can_access_family_member(p_member_id UUID, p_member_phone TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active = TRUE
      AND p.account_status = 'approved'
      AND p.must_change_password = FALSE
      AND public.is_jwt_session_valid(p.sessions_revoked_at)
      AND (
        p.role IN ('admin', 'supervisor', 'viewer')
        OR (
          p.role = 'member'
          AND p.linked_member_id IS NOT NULL
          AND p.linked_member_id = p_member_id
        )
      )
  );
$$;

-- Block direct client bypass of mandatory password change
CREATE OR REPLACE FUNCTION public.clear_must_change_password()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Direct bypass of mandatory password change is prohibited. Use /api/account/change-password.'
    USING ERRCODE = 'insufficient_privilege';
END;
$$;

-- Server-only helper to clear must_change_password AFTER server-verified password update
CREATE OR REPLACE FUNCTION public.admin_clear_must_change_password(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.profiles
  SET must_change_password = FALSE,
      updated_at = NOW()
  WHERE id = p_user_id;
END;
$$;

-- ============================================================================
-- 3. LEASE-BASED RESILIENT ATOMIC BOOTSTRAP LOCK (service_role ONLY)
-- ============================================================================

DROP FUNCTION IF EXISTS public.claim_admin_bootstrap_lock();
DROP FUNCTION IF EXISTS public.claim_admin_bootstrap_lock(INTEGER);
DROP FUNCTION IF EXISTS public.finalize_admin_bootstrap_lock(UUID);
DROP FUNCTION IF EXISTS public.finalize_admin_bootstrap_lock(UUID, UUID);
DROP FUNCTION IF EXISTS public.release_admin_bootstrap_lock();
DROP FUNCTION IF EXISTS public.release_admin_bootstrap_lock(UUID);

CREATE OR REPLACE FUNCTION public.claim_admin_bootstrap_lock(p_ttl_seconds INTEGER DEFAULT 120)
RETURNS TABLE (
  acquired BOOLEAN,
  lock_token UUID,
  reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.system_bootstrap_state%ROWTYPE;
  v_token UUID;
  v_ttl INTEGER;
BEGIN
  v_ttl := GREATEST(30, LEAST(300, COALESCE(p_ttl_seconds, 120)));

  INSERT INTO public.system_bootstrap_state (id, initialized, lock_status)
  VALUES ('main', FALSE, 'open')
  ON CONFLICT (id) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.system_bootstrap_state
  WHERE id = 'main'
  FOR UPDATE;

  -- Permanently locked once initialized or if any active approved admin already exists
  IF v_row.initialized = TRUE OR v_row.lock_status = 'completed' OR EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE role = 'admin'
      AND account_status = 'approved'
      AND is_active = TRUE
  ) THEN
    UPDATE public.system_bootstrap_state
    SET initialized = TRUE,
        lock_status = 'completed',
        initialized_at = COALESCE(initialized_at, NOW()),
        lock_token = NULL,
        lock_claimed_at = NULL,
        lock_expires_at = NULL,
        updated_at = NOW()
    WHERE id = 'main';

    RETURN QUERY SELECT FALSE, NULL::UUID, 'already_initialized'::TEXT;
    RETURN;
  END IF;

  -- If another serverless invocation currently holds a non-expired lease, reject concurrently
  IF v_row.lock_status = 'in_progress'
     AND v_row.lock_expires_at IS NOT NULL
     AND v_row.lock_expires_at > NOW() THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, 'in_progress'::TEXT;
    RETURN;
  END IF;

  -- Open or expired stale lease -> claim with a fresh lease token and bounded TTL
  v_token := gen_random_uuid();

  UPDATE public.system_bootstrap_state
  SET initialized = FALSE,
      lock_status = 'in_progress',
      lock_token = v_token,
      lock_claimed_at = NOW(),
      lock_expires_at = NOW() + make_interval(secs => v_ttl),
      updated_at = NOW()
  WHERE id = 'main';

  RETURN QUERY SELECT TRUE, v_token, 'acquired'::TEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_admin_bootstrap_lock(
  p_admin_id UUID,
  p_lock_token UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  UPDATE public.system_bootstrap_state
  SET initialized = TRUE,
      lock_status = 'completed',
      initialized_by = p_admin_id,
      initialized_at = COALESCE(initialized_at, NOW()),
      lock_token = NULL,
      lock_claimed_at = NULL,
      lock_expires_at = NULL,
      updated_at = NOW()
  WHERE id = 'main'
    AND initialized = FALSE
    AND lock_status = 'in_progress'
    AND lock_token = p_lock_token;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_admin_bootstrap_lock(p_lock_token UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.system_bootstrap_state
  SET initialized = FALSE,
      lock_status = 'open',
      initialized_by = NULL,
      initialized_at = NULL,
      lock_token = NULL,
      lock_claimed_at = NULL,
      lock_expires_at = NULL,
      updated_at = NOW()
  WHERE id = 'main'
    AND initialized = FALSE
    AND lock_status = 'in_progress'
    AND lock_token = p_lock_token
    AND NOT EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE role = 'admin'
        AND account_status = 'approved'
        AND is_active = TRUE
    );
END;
$$;

-- Session revocation: deletes active Supabase Auth sessions + refresh tokens and stamps sessions_revoked_at
CREATE OR REPLACE FUNCTION public.admin_revoke_user_sessions(p_target_user_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_deleted_sessions INTEGER := 0;
BEGIN
  DELETE FROM auth.refresh_tokens WHERE user_id = p_target_user_id::TEXT;
  DELETE FROM auth.sessions WHERE user_id = p_target_user_id;
  GET DIAGNOSTICS v_deleted_sessions = ROW_COUNT;

  UPDATE public.profiles
  SET sessions_revoked_at = NOW(),
      updated_at = NOW()
  WHERE id = p_target_user_id;

  RETURN v_deleted_sessions;
END;
$$;

-- Durable PostgreSQL rate limiter for stateless Vercel serverless invocations (service_role ONLY)
CREATE OR REPLACE FUNCTION public.check_api_rate_limit(
  p_bucket_key TEXT,
  p_max_requests INTEGER,
  p_window_seconds INTEGER
)
RETURNS TABLE (
  allowed BOOLEAN,
  remaining INTEGER,
  retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_window INTERVAL := make_interval(secs => GREATEST(1, p_window_seconds));
  v_row public.api_rate_limits%ROWTYPE;
  v_retry INTEGER := 0;
BEGIN
  -- Lightweight cleanup of stale buckets (>24h old)
  DELETE FROM public.api_rate_limits
  WHERE updated_at < v_now - INTERVAL '24 hours';

  INSERT INTO public.api_rate_limits (bucket_key, window_started_at, request_count, updated_at)
  VALUES (p_bucket_key, v_now, 1, v_now)
  ON CONFLICT (bucket_key) DO UPDATE
  SET window_started_at = CASE
        WHEN public.api_rate_limits.window_started_at + v_window <= v_now THEN v_now
        ELSE public.api_rate_limits.window_started_at
      END,
      request_count = CASE
        WHEN public.api_rate_limits.window_started_at + v_window <= v_now THEN 1
        ELSE public.api_rate_limits.request_count + 1
      END,
      updated_at = v_now
  RETURNING * INTO v_row;

  IF v_row.request_count > p_max_requests THEN
    v_retry := GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM ((v_row.window_started_at + v_window) - v_now)))::INTEGER
    );
    RETURN QUERY SELECT FALSE, 0, v_retry;
    RETURN;
  END IF;

  RETURN QUERY SELECT TRUE, GREATEST(0, p_max_requests - v_row.request_count), 0;
END;
$$;

-- ============================================================================
-- 4. DATABASE-LEVEL SECURITY TRIGGERS ON public.profiles
-- ============================================================================

-- 4.1 Column-level mutation guard: prevents any non-service_role update to privileged columns
CREATE OR REPLACE FUNCTION public.enforce_profile_update_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  -- Allow privileged server-side service_role and direct DB owner migrations
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  -- Authenticated PostgREST clients may ONLY modify their own full_name
  IF OLD.id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Unauthorized profile modification'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.username IS DISTINCT FROM OLD.username
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.phone IS DISTINCT FROM OLD.phone
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
     OR NEW.status_reason IS DISTINCT FROM OLD.status_reason
     OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
     OR NEW.linked_member_id IS DISTINCT FROM OLD.linked_member_id
     OR NEW.sessions_revoked_at IS DISTINCT FROM OLD.sessions_revoked_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Unauthorized modification of protected profile fields'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF char_length(trim(COALESCE(NEW.full_name, ''))) < 2
     OR char_length(NEW.full_name) > 80 THEN
    RAISE EXCEPTION 'Invalid full_name length'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_enforce_update_guard ON public.profiles;
CREATE TRIGGER trg_profiles_enforce_update_guard
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_update_guard();

-- 4.2 Atomic last-active-administrator safeguard (prevents DELETE, demotion, suspension, or deactivation)
CREATE OR REPLACE FUNCTION public.protect_last_active_admin()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_removing_admin BOOLEAN := FALSE;
  v_remaining_admins INTEGER := 0;
BEGIN
  IF OLD.role = 'admin'
     AND OLD.account_status = 'approved'
     AND OLD.is_active = TRUE THEN
    IF TG_OP = 'DELETE' THEN
      v_is_removing_admin := TRUE;
    ELSIF NEW.role <> 'admin'
       OR NEW.account_status <> 'approved'
       OR NEW.is_active = FALSE THEN
      v_is_removing_admin := TRUE;
    END IF;
  END IF;

  IF v_is_removing_admin THEN
    -- Lock all active approved admin rows in deterministic order to eliminate concurrent races
    PERFORM id
    FROM public.profiles
    WHERE role = 'admin'
      AND account_status = 'approved'
      AND is_active = TRUE
    ORDER BY id
    FOR UPDATE;

    SELECT COUNT(*)
    INTO v_remaining_admins
    FROM public.profiles
    WHERE role = 'admin'
      AND account_status = 'approved'
      AND is_active = TRUE
      AND id <> OLD.id;

    IF v_remaining_admins < 1 THEN
      RAISE EXCEPTION 'LAST_ACTIVE_ADMIN_PROTECTED: Cannot delete, demote, suspend, or deactivate the last active administrator'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_protect_last_active_admin ON public.profiles;
CREATE TRIGGER trg_profiles_protect_last_active_admin
  BEFORE UPDATE OR DELETE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_last_active_admin();

-- ============================================================================
-- 5. LEAST-PRIVILEGE GRANTS & FUNCTION EXECUTION CONTROLS
-- ============================================================================

-- No anonymous table access anywhere in public schema
REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.system_bootstrap_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.fund_settings FROM anon;
REVOKE ALL ON TABLE public.family_members FROM anon;
REVOKE ALL ON TABLE public.monthly_payments FROM anon;
REVOKE ALL ON TABLE public.payment_attachments FROM anon;
REVOKE ALL ON TABLE public.activity_logs FROM anon;
REVOKE ALL ON TABLE public.password_recovery_requests FROM PUBLIC, anon, authenticated;

-- Restrict authenticated grants on profiles to SELECT + UPDATE(full_name) ONLY
REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (full_name) ON TABLE public.profiles TO authenticated;

-- Audit logs are strictly read-only for authenticated clients (written only via DB triggers / service_role)
REVOKE INSERT, UPDATE, DELETE ON TABLE public.activity_logs FROM authenticated;
GRANT SELECT ON TABLE public.activity_logs TO authenticated;

-- Password recovery requests: admins may only observe non-sensitive columns (NEVER hash or salt);
-- all creation & resolution occurs exclusively via server-side API (service_role).
GRANT SELECT (
  id,
  user_id,
  submitted_full_name,
  submitted_phone,
  verification_code_hint,
  identity_note,
  status,
  resolved_by,
  resolved_at,
  resolution_note,
  failed_attempts,
  max_attempts,
  expires_at,
  created_at
) ON TABLE public.password_recovery_requests TO authenticated;

-- Ensure service_role retains full server-side privileges
GRANT ALL ON TABLE public.profiles TO service_role;
GRANT ALL ON TABLE public.system_bootstrap_state TO service_role;
GRANT ALL ON TABLE public.api_rate_limits TO service_role;
GRANT ALL ON TABLE public.password_recovery_requests TO service_role;
GRANT ALL ON TABLE public.activity_logs TO service_role;

-- Function execution grants (strictly least privilege)
REVOKE ALL ON FUNCTION public.clear_must_change_password() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_clear_must_change_password(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_admin_bootstrap_lock(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_admin_bootstrap_lock(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_admin_bootstrap_lock(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_revoke_user_sessions(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_api_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.clear_must_change_password() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_clear_must_change_password(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_admin_bootstrap_lock(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_admin_bootstrap_lock(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_admin_bootstrap_lock(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_revoke_user_sessions(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_api_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.is_jwt_session_valid(TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.normalize_bahrain_digits(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_approved_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_account_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_any_role(TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_family_member(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_jwt_session_valid(TIMESTAMPTZ) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.normalize_bahrain_digits(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_account_status() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_any_role(TEXT[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_access_family_member(UUID, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 6. HARDENED ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_bootstrap_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fund_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_recovery_requests ENABLE ROW LEVEL SECURITY;

-- 6.1 profiles: self-select requires non-revoked JWT; admin/supervisor select via active non-revoked role;
-- self-update strictly limited to own full_name (backed by column grants + BEFORE UPDATE trigger);
-- remove broad profiles_admin_all client mutation policy (admin mutations go through server /api/admin/*).
DROP POLICY IF EXISTS "profiles_select_self_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_self_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    (id = auth.uid() AND public.is_jwt_session_valid(sessions_revoked_at))
    OR public.has_any_role(ARRAY['admin', 'supervisor'])
  );

DROP POLICY IF EXISTS "profiles_update_self_safe" ON public.profiles;
CREATE POLICY "profiles_update_self_safe"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (
    id = auth.uid()
    AND public.is_approved_user()
  )
  WITH CHECK (
    id = auth.uid()
    AND public.is_approved_user()
  );

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;

-- 6.2 password_recovery_requests: admin SELECT only (hash & salt excluded via column-level GRANT);
-- no client-side INSERT/UPDATE/DELETE (managed exclusively by server API).
DROP POLICY IF EXISTS "password_recovery_admin_select" ON public.password_recovery_requests;
CREATE POLICY "password_recovery_admin_select"
  ON public.password_recovery_requests FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']));

DROP POLICY IF EXISTS "password_recovery_admin_update" ON public.password_recovery_requests;

-- 6.3 Re-verify family_members, monthly_payments, payment_attachments, and Storage policies
-- (all invoke can_access_family_member / has_any_role which enforce linked_member_id + JWT iat revocation)
DROP POLICY IF EXISTS "family_members_select_active" ON public.family_members;
CREATE POLICY "family_members_select_active"
  ON public.family_members FOR SELECT
  TO authenticated
  USING (public.can_access_family_member(id, phone));

DROP POLICY IF EXISTS "monthly_payments_select_active" ON public.monthly_payments;
CREATE POLICY "monthly_payments_select_active"
  ON public.monthly_payments FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.family_members fm
      WHERE fm.id = monthly_payments.member_id
        AND public.can_access_family_member(fm.id, fm.phone)
    )
  );

DROP POLICY IF EXISTS "payment_attachments_select_active" ON public.payment_attachments;
CREATE POLICY "payment_attachments_select_active"
  ON public.payment_attachments FOR SELECT
  TO authenticated
  USING (
    public.has_any_role(ARRAY['admin', 'supervisor', 'viewer'])
    OR (
      member_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.family_members fm
        WHERE fm.id = payment_attachments.member_id
          AND public.can_access_family_member(fm.id, fm.phone)
      )
    )
  );

DROP POLICY IF EXISTS "fund_attachments_read_active" ON storage.objects;
CREATE POLICY "fund_attachments_read_active"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'fund-attachments'
    AND (
      public.has_any_role(ARRAY['admin', 'supervisor', 'viewer'])
      OR EXISTS (
        SELECT 1
        FROM public.payment_attachments pa
        JOIN public.family_members fm ON fm.id = pa.member_id
        WHERE pa.storage_path = storage.objects.name
          AND public.can_access_family_member(fm.id, fm.phone)
      )
    )
  );

-- ============================================================================
-- VERIFICATION QUERIES (OPTIONAL — RUN AFTER APPLYING PATCH)
-- ============================================================================
-- SELECT proname, proacl FROM pg_proc WHERE pronamespace = 'public'::regnamespace
--   AND proname IN ('clear_must_change_password', 'claim_admin_bootstrap_lock',
--                   'admin_revoke_user_sessions', 'check_api_rate_limit');
-- SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.profiles'::regclass AND NOT tgisinternal;
-- ============================================================================
