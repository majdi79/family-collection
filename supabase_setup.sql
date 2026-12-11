-- ============================================================================
-- صندوق العائلة (Family Monthly Fund) — Complete Supabase PostgreSQL Setup
-- File Location: /supabase_setup.sql (project root alongside package.json)
-- Execute in: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Safe & idempotent: can be re-run without destroying existing data.
-- Supports free Bahrain (+973) phone + password authentication, admin approval
-- statuses (pending/approved/rejected/suspended), admin-managed password
-- recovery, free TOTP MFA, strict RLS, and zero automatic first-user admin.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. TABLES, PRIMARY KEYS, FOREIGN KEYS & CHECK CONSTRAINTS
-- ============================================================================

-- 1.1 User Profiles, Approval Workflow & 4-Role RBAC (1:1 linked to auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT NOT NULL UNIQUE,
  email TEXT,
  full_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('admin', 'supervisor', 'member', 'viewer')),
  account_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (account_status IN ('pending', 'approved', 'rejected', 'suspended', 'deactivated')),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  status_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(status_reason) <= 240),
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  sessions_revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ensure columns exist when re-running on an existing database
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
  ADD COLUMN IF NOT EXISTS sessions_revoked_at TIMESTAMPTZ;
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS supervisor_scope TEXT NOT NULL DEFAULT 'both';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_supervisor_scope_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_supervisor_scope_check
      CHECK (supervisor_scope IN ('monthly', 'ramadan', 'both'));
  END IF;
END $$;

-- 1.1b Atomic One-Time Administrator Bootstrap State Table (with lease TTL for resilience)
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

INSERT INTO public.system_bootstrap_state (id, initialized, lock_status)
VALUES ('main', FALSE, 'open')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.system_bootstrap_state ENABLE ROW LEVEL SECURITY;

-- 1.1c Durable Serverless Rate Limiting Table (service_role ONLY)
CREATE TABLE IF NOT EXISTS public.api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_count INTEGER NOT NULL DEFAULT 1 CHECK (request_count >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;

-- 1.2 Shared Fund Settings (singleton row id = 'main', currency fixed to 'د.ب')
CREATE TABLE IF NOT EXISTS public.fund_settings (
  id TEXT PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  fund_name TEXT NOT NULL DEFAULT 'صندوق العائلة'
    CHECK (char_length(fund_name) BETWEEN 1 AND 80),
  currency TEXT NOT NULL DEFAULT 'د.ب'
    CHECK (currency = 'د.ب'),
  reminder_template TEXT NOT NULL DEFAULT
    E'السلام عليكم {الاسم}،\nنود تذكيرك بلطف باشتراك {اسم_الصندوق} لشهر {الشهر}.\nالمبلغ المقرر: {المبلغ_المقرر}\nالمتبقي للدفع: {المتبقي}\nجزاك الله خيراً على التزامك وتعاونك.'
    CHECK (char_length(reminder_template) BETWEEN 1 AND 600),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.fund_settings (id)
VALUES ('main')
ON CONFLICT (id) DO NOTHING;

-- 1.3 Family Members
CREATE TABLE IF NOT EXISTS public.family_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key TEXT UNIQUE,
  name TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  phone TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 24),
  relation TEXT NOT NULL DEFAULT '' CHECK (char_length(relation) <= 40),
  monthly_amount NUMERIC(12, 3) NOT NULL DEFAULT 0
    CHECK (monthly_amount >= 0 AND monthly_amount <= 1000000),
  start_month TEXT NOT NULL
    CHECK (start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Link optional personal family_member record for 'member' role isolation
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS linked_member_id UUID REFERENCES public.family_members(id) ON DELETE SET NULL;

-- 1.4 Monthly Payments (unique per member + month_key)
CREATE TABLE IF NOT EXISTS public.monthly_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.family_members(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  expected_amount NUMERIC(12, 3) NOT NULL DEFAULT 0
    CHECK (expected_amount >= 0 AND expected_amount <= 1000000),
  paid_amount NUMERIC(12, 3) NOT NULL DEFAULT 0
    CHECK (paid_amount >= 0 AND paid_amount <= 1000000),
  status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (status IN ('paid', 'partial', 'unpaid')),
  paid_date TEXT NOT NULL DEFAULT ''
    CHECK (paid_date = '' OR paid_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 160),
  last_reminded_at TIMESTAMPTZ,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT monthly_payments_member_month_unique UNIQUE (member_id, month_key)
);

-- 1.5 Payment Receipts & Attachments (metadata for private Supabase Storage bucket)
CREATE TABLE IF NOT EXISTS public.payment_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID REFERENCES public.family_members(id) ON DELETE CASCADE,
  payment_id UUID REFERENCES public.monthly_payments(id) ON DELETE SET NULL,
  month_key TEXT CHECK (month_key IS NULL OR month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 140),
  file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 255),
  mime_type TEXT NOT NULL CHECK (char_length(mime_type) BETWEEN 1 AND 120),
  file_size BIGINT NOT NULL CHECK (file_size > 0 AND file_size <= 10485760),
  storage_path TEXT NOT NULL UNIQUE,
  uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1.6 Activity Audit Logs (populated automatically via database triggers & server functions)
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT 'النظام',
  actor_role TEXT NOT NULL DEFAULT 'system',
  action TEXT NOT NULL
    CHECK (action IN ('create', 'update', 'delete', 'backup', 'restore', 'migrate', 'user_manage')),
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1.7 Administrator-Managed Password Recovery Requests (zero SMS cost, salted hash codes, no plaintext)
CREATE TABLE IF NOT EXISTS public.password_recovery_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  submitted_full_name TEXT NOT NULL CHECK (char_length(trim(submitted_full_name)) BETWEEN 1 AND 80),
  submitted_phone TEXT NOT NULL CHECK (submitted_phone ~ '^\+973[1-9][0-9]{7}$'),
  verification_code TEXT NOT NULL CHECK (char_length(verification_code) BETWEEN 4 AND 24),
  verification_code_hash TEXT,
  verification_code_salt TEXT,
  verification_code_hint TEXT NOT NULL DEFAULT '',
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  identity_note TEXT NOT NULL DEFAULT '' CHECK (char_length(identity_note) <= 240),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'rejected', 'expired')),
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT NOT NULL DEFAULT '' CHECK (char_length(resolution_note) <= 240),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. INDEXES
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_active ON public.profiles(is_active);
CREATE INDEX IF NOT EXISTS idx_profiles_account_status ON public.profiles(account_status);
CREATE INDEX IF NOT EXISTS idx_profiles_linked_member ON public.profiles(linked_member_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_phone_unique
  ON public.profiles(phone)
  WHERE phone <> '';
CREATE INDEX IF NOT EXISTS idx_family_members_active_name ON public.family_members(is_active, name);
CREATE INDEX IF NOT EXISTS idx_monthly_payments_month_key ON public.monthly_payments(month_key);
CREATE INDEX IF NOT EXISTS idx_monthly_payments_member_id ON public.monthly_payments(member_id);
CREATE INDEX IF NOT EXISTS idx_monthly_payments_status ON public.monthly_payments(status);
CREATE INDEX IF NOT EXISTS idx_payment_attachments_member_id ON public.payment_attachments(member_id);
CREATE INDEX IF NOT EXISTS idx_payment_attachments_payment_id ON public.payment_attachments(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_attachments_month_key ON public.payment_attachments(month_key);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON public.activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_entity ON public.activity_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_password_recovery_status_created
  ON public.password_recovery_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_recovery_phone
  ON public.password_recovery_requests(submitted_phone, created_at DESC);

-- ============================================================================
-- 3. FUNCTIONS & TRIGGERS
-- ============================================================================

-- 3.1 Automatic updated_at maintenance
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

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_fund_settings_updated_at ON public.fund_settings;
CREATE TRIGGER trg_fund_settings_updated_at
  BEFORE UPDATE ON public.fund_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_family_members_updated_at ON public.family_members;
CREATE TRIGGER trg_family_members_updated_at
  BEFORE UPDATE ON public.family_members
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_monthly_payments_updated_at ON public.monthly_payments;
CREATE TRIGGER trg_monthly_payments_updated_at
  BEFORE UPDATE ON public.monthly_payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3.2 SECURITY DEFINER RBAC, Approval, JWT Revocation, Password-Change & Bootstrap helpers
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

-- Requires account_status = 'approved', is_active = TRUE, must_change_password = FALSE, AND non-revoked JWT.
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

-- Fund-specific supervision check ('monthly' or 'ramadan'):
-- Approved admins always pass; approved supervisors pass when supervisor_scope matches target_fund or 'both'.
CREATE OR REPLACE FUNCTION public.has_fund_supervision(target_fund TEXT)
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
        p.role = 'admin'
        OR (
          p.role = 'supervisor'
          AND COALESCE(p.supervisor_scope, 'both') IN (target_fund, 'both')
        )
      )
  );
$$;

-- Member role access is strictly limited to administrator-verified linked_member_id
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

-- Block direct client call to clear_must_change_password()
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

-- Lease-based atomic server-side bootstrap lock & session revocation (service_role ONLY)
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

  IF v_row.initialized = TRUE OR v_row.lock_status = 'completed' OR EXISTS (
    SELECT 1 FROM public.profiles
    WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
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

  IF v_row.lock_status = 'in_progress'
     AND v_row.lock_expires_at IS NOT NULL
     AND v_row.lock_expires_at > NOW() THEN
    RETURN QUERY SELECT FALSE, NULL::UUID, 'in_progress'::TEXT;
    RETURN;
  END IF;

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

CREATE OR REPLACE FUNCTION public.finalize_admin_bootstrap_lock(p_admin_id UUID, p_lock_token UUID)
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
      SELECT 1 FROM public.profiles
      WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
    );
END;
$$;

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

-- Column-level self-update guard & last-active-admin protection triggers on public.profiles
CREATE OR REPLACE FUNCTION public.enforce_profile_update_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', TRUE), '');
BEGIN
  IF v_jwt_role = 'service_role' OR current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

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

-- Least-privilege table & function grants
REVOKE ALL ON TABLE public.profiles FROM anon;
REVOKE ALL ON TABLE public.system_bootstrap_state FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.api_rate_limits FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.fund_settings FROM anon;
REVOKE ALL ON TABLE public.family_members FROM anon;
REVOKE ALL ON TABLE public.monthly_payments FROM anon;
REVOKE ALL ON TABLE public.payment_attachments FROM anon;
REVOKE ALL ON TABLE public.activity_logs FROM anon;
REVOKE ALL ON TABLE public.password_recovery_requests FROM PUBLIC, anon, authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (full_name) ON TABLE public.profiles TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.activity_logs FROM authenticated;
GRANT SELECT ON TABLE public.activity_logs TO authenticated;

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

REVOKE ALL ON FUNCTION public.is_jwt_session_valid(TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.normalize_bahrain_digits(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_approved_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_account_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_any_role(TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_fund_supervision(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_family_member(UUID, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_jwt_session_valid(TIMESTAMPTZ) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.normalize_bahrain_digits(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_account_status() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_any_role(TEXT[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_fund_supervision(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_access_family_member(UUID, TEXT) TO authenticated, service_role;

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

-- 3.3 Auto-create user profile when a new auth.users row is created
-- IMPORTANT SECURITY POLICY:
-- - Automatic first-user administrator assignment is DISABLED.
-- - Every self-registered user ALWAYS starts as role='viewer', account_status='pending', is_active=FALSE.
-- - Only server-side Admin API / atomic bootstrap (app_metadata.provisioned_by_admin = true)
--   may assign an explicit role and approved status.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_requested_role TEXT;
  v_requested_status TEXT;
  v_assigned_role TEXT := 'viewer';
  v_assigned_status TEXT := 'pending';
  v_is_active BOOLEAN := FALSE;
  v_base_username TEXT;
  v_username TEXT;
  v_full_name TEXT;
  v_phone TEXT;
BEGIN
  v_requested_role := COALESCE(NEW.raw_app_meta_data->>'role', '');
  v_requested_status := COALESCE(NEW.raw_app_meta_data->>'account_status', '');

  IF COALESCE((NEW.raw_app_meta_data->>'provisioned_by_admin')::BOOLEAN, FALSE) = TRUE THEN
    IF v_requested_role IN ('admin', 'supervisor', 'member', 'viewer') THEN
      v_assigned_role := v_requested_role;
    ELSIF v_requested_role = 'user' THEN
      v_assigned_role := 'viewer';
    END IF;
    IF v_requested_status IN ('pending', 'approved', 'rejected', 'suspended', 'deactivated') THEN
      v_assigned_status := v_requested_status;
    ELSE
      v_assigned_status := 'approved';
    END IF;
    v_is_active := (v_assigned_status = 'approved');
  ELSE
    v_assigned_role := 'viewer';
    v_assigned_status := 'pending';
    v_is_active := FALSE;
  END IF;

  v_phone := COALESCE(
    NULLIF(trim(COALESCE(NEW.phone, '')), ''),
    NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'phone', '')), ''),
    ''
  );
  IF v_phone <> '' AND left(v_phone, 1) <> '+' THEN
    v_phone := '+' || regexp_replace(v_phone, '[^0-9]', '', 'g');
  END IF;

  v_base_username := NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'username', '')), '');
  IF v_base_username IS NULL THEN
    IF v_phone <> '' THEN
      v_base_username := v_phone;
    ELSIF NEW.email IS NOT NULL AND NEW.email LIKE '%@familyfund.local' THEN
      v_base_username := split_part(NEW.email, '@', 1);
    ELSIF NEW.email IS NOT NULL AND NEW.email LIKE '%@users.familyfund.app' THEN
      v_base_username := split_part(NEW.email, '@', 1);
    ELSIF NEW.email IS NOT NULL AND NEW.email <> '' THEN
      v_base_username := NEW.email;
    ELSE
      v_base_username := 'user_' || substr(NEW.id::TEXT, 1, 8);
    END IF;
  END IF;

  v_username := lower(v_base_username);
  IF EXISTS (SELECT 1 FROM public.profiles WHERE username = v_username AND id <> NEW.id) THEN
    v_username := v_username || '_' || substr(NEW.id::TEXT, 1, 6);
  END IF;

  v_full_name := COALESCE(
    NULLIF(trim(COALESCE(NEW.raw_user_meta_data->>'full_name', '')), ''),
    v_username
  );

  INSERT INTO public.profiles (
    id,
    username,
    email,
    full_name,
    phone,
    role,
    account_status,
    is_active,
    approved_at
  )
  VALUES (
    NEW.id,
    v_username,
    NEW.email,
    v_full_name,
    v_phone,
    v_assigned_role,
    v_assigned_status,
    v_is_active,
    CASE WHEN v_assigned_status = 'approved' THEN NOW() ELSE NULL END
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 3.4 Automatic Activity Audit Trigger across core tables
CREATE OR REPLACE FUNCTION public.record_table_activity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id UUID;
  v_actor_name TEXT := 'النظام';
  v_actor_role TEXT := 'system';
  v_action TEXT;
  v_entity_id TEXT;
  v_summary TEXT;
  v_metadata JSONB := '{}'::jsonb;
BEGIN
  v_actor_id := auth.uid();

  IF v_actor_id IS NOT NULL THEN
    SELECT COALESCE(NULLIF(full_name, ''), username), role
    INTO v_actor_name, v_actor_role
    FROM public.profiles
    WHERE id = v_actor_id;

    v_actor_name := COALESCE(v_actor_name, 'مستخدم');
    v_actor_role := COALESCE(v_actor_role, 'user');
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'update';
  ELSE
    v_action := 'delete';
  END IF;

  IF TG_TABLE_NAME = 'family_members' THEN
    v_entity_id := COALESCE(NEW.id, OLD.id)::TEXT;
    v_summary := CASE TG_OP
      WHEN 'INSERT' THEN 'إضافة فرد: ' || NEW.name
      WHEN 'UPDATE' THEN 'تحديث بيانات فرد: ' || NEW.name
      ELSE 'حذف فرد: ' || OLD.name
    END;
    v_metadata := jsonb_build_object(
      'name', COALESCE(NEW.name, OLD.name),
      'monthly_amount', COALESCE(NEW.monthly_amount, OLD.monthly_amount),
      'is_active', COALESCE(NEW.is_active, OLD.is_active)
    );
  ELSIF TG_TABLE_NAME = 'monthly_payments' THEN
    v_entity_id := COALESCE(NEW.id, OLD.id)::TEXT;
    v_summary := CASE TG_OP
      WHEN 'INSERT' THEN 'تسجيل دفعة لشهر ' || NEW.month_key || ' (' || NEW.paid_amount || ' د.ب)'
      WHEN 'UPDATE' THEN 'تعديل دفعة لشهر ' || NEW.month_key || ' (' || NEW.paid_amount || ' د.ب)'
      ELSE 'حذف دفعة لشهر ' || OLD.month_key
    END;
    v_metadata := jsonb_build_object(
      'member_id', COALESCE(NEW.member_id, OLD.member_id),
      'month_key', COALESCE(NEW.month_key, OLD.month_key),
      'paid_amount', COALESCE(NEW.paid_amount, OLD.paid_amount),
      'status', COALESCE(NEW.status, OLD.status)
    );
  ELSIF TG_TABLE_NAME = 'payment_attachments' THEN
    v_entity_id := COALESCE(NEW.id, OLD.id)::TEXT;
    v_summary := CASE TG_OP
      WHEN 'INSERT' THEN 'رفع مرفق: ' || NEW.title
      WHEN 'UPDATE' THEN 'تحديث مرفق: ' || NEW.title
      ELSE 'حذف مرفق: ' || OLD.title
    END;
    v_metadata := jsonb_build_object(
      'file_name', COALESCE(NEW.file_name, OLD.file_name),
      'month_key', COALESCE(NEW.month_key, OLD.month_key)
    );
  ELSIF TG_TABLE_NAME = 'fund_settings' THEN
    v_entity_id := 'main';
    v_summary := 'تحديث إعدادات الصندوق: ' || COALESCE(NEW.fund_name, OLD.fund_name);
    v_metadata := jsonb_build_object('fund_name', COALESCE(NEW.fund_name, OLD.fund_name));
  ELSE
    v_entity_id := COALESCE(NEW.id, OLD.id)::TEXT;
    v_summary := TG_TABLE_NAME || ' ' || TG_OP;
  END IF;

  INSERT INTO public.activity_logs (
    actor_id,
    actor_name,
    actor_role,
    action,
    entity_type,
    entity_id,
    summary,
    metadata
  ) VALUES (
    v_actor_id,
    v_actor_name,
    v_actor_role,
    v_action,
    TG_TABLE_NAME,
    v_entity_id,
    v_summary,
    v_metadata
  );

  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_family_members ON public.family_members;
CREATE TRIGGER trg_audit_family_members
  AFTER INSERT OR UPDATE OR DELETE ON public.family_members
  FOR EACH ROW EXECUTE FUNCTION public.record_table_activity();

DROP TRIGGER IF EXISTS trg_audit_monthly_payments ON public.monthly_payments;
CREATE TRIGGER trg_audit_monthly_payments
  AFTER INSERT OR UPDATE OR DELETE ON public.monthly_payments
  FOR EACH ROW EXECUTE FUNCTION public.record_table_activity();

DROP TRIGGER IF EXISTS trg_audit_payment_attachments ON public.payment_attachments;
CREATE TRIGGER trg_audit_payment_attachments
  AFTER INSERT OR UPDATE OR DELETE ON public.payment_attachments
  FOR EACH ROW EXECUTE FUNCTION public.record_table_activity();

DROP TRIGGER IF EXISTS trg_audit_fund_settings ON public.fund_settings;
CREATE TRIGGER trg_audit_fund_settings
  AFTER UPDATE ON public.fund_settings
  FOR EACH ROW EXECUTE FUNCTION public.record_table_activity();

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES FOR EVERY TABLE
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fund_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_recovery_requests ENABLE ROW LEVEL SECURITY;

-- 4.1 profiles policies
-- Self-select requires a non-revoked JWT; approved admins/supervisors can view other profiles.
DROP POLICY IF EXISTS "profiles_select_self_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_self_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    (id = auth.uid() AND public.is_jwt_session_valid(sessions_revoked_at))
    OR public.has_any_role(ARRAY['admin', 'supervisor'])
  );

-- Approved users can ONLY update their own full_name (column grants + BEFORE UPDATE trigger
-- block any mutation of phone, linked_member_id, role, account_status, approval, or session fields).
DROP POLICY IF EXISTS "profiles_update_self_safe" ON public.profiles;
CREATE POLICY "profiles_update_self_safe"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND public.is_approved_user())
  WITH CHECK (id = auth.uid() AND public.is_approved_user());

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;

-- 4.2 fund_settings policies (approved users only)
DROP POLICY IF EXISTS "fund_settings_select_active" ON public.fund_settings;
CREATE POLICY "fund_settings_select_active"
  ON public.fund_settings FOR SELECT
  TO authenticated
  USING (public.is_approved_user());

DROP POLICY IF EXISTS "fund_settings_update_admin_supervisor" ON public.fund_settings;
CREATE POLICY "fund_settings_update_admin_supervisor"
  ON public.fund_settings FOR UPDATE
  TO authenticated
  USING (public.has_fund_supervision('monthly'))
  WITH CHECK (public.has_fund_supervision('monthly'));

-- 4.3 family_members policies (scoped for 'member' role to their personal record)
DROP POLICY IF EXISTS "family_members_select_active" ON public.family_members;
CREATE POLICY "family_members_select_active"
  ON public.family_members FOR SELECT
  TO authenticated
  USING (public.can_access_family_member(id, phone));

DROP POLICY IF EXISTS "family_members_insert_admin_supervisor" ON public.family_members;
CREATE POLICY "family_members_insert_admin_supervisor"
  ON public.family_members FOR INSERT
  TO authenticated
  WITH CHECK (public.has_fund_supervision('monthly'));

DROP POLICY IF EXISTS "family_members_update_admin_supervisor" ON public.family_members;
CREATE POLICY "family_members_update_admin_supervisor"
  ON public.family_members FOR UPDATE
  TO authenticated
  USING (public.has_fund_supervision('monthly'))
  WITH CHECK (public.has_fund_supervision('monthly'));

DROP POLICY IF EXISTS "family_members_delete_admin_supervisor" ON public.family_members;
CREATE POLICY "family_members_delete_admin_supervisor"
  ON public.family_members FOR DELETE
  TO authenticated
  USING (public.has_fund_supervision('monthly'));

-- 4.4 monthly_payments policies (scoped for 'member' role to their personal payments)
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

DROP POLICY IF EXISTS "monthly_payments_insert_admin_supervisor" ON public.monthly_payments;
CREATE POLICY "monthly_payments_insert_admin_supervisor"
  ON public.monthly_payments FOR INSERT
  TO authenticated
  WITH CHECK (public.has_fund_supervision('monthly'));

DROP POLICY IF EXISTS "monthly_payments_update_admin_supervisor" ON public.monthly_payments;
CREATE POLICY "monthly_payments_update_admin_supervisor"
  ON public.monthly_payments FOR UPDATE
  TO authenticated
  USING (public.has_fund_supervision('monthly'))
  WITH CHECK (public.has_fund_supervision('monthly'));

DROP POLICY IF EXISTS "monthly_payments_delete_admin_supervisor" ON public.monthly_payments;
CREATE POLICY "monthly_payments_delete_admin_supervisor"
  ON public.monthly_payments FOR DELETE
  TO authenticated
  USING (public.has_fund_supervision('monthly'));

-- 4.5 payment_attachments policies (scoped for 'member' role to their personal attachments)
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

DROP POLICY IF EXISTS "payment_attachments_insert_admin_supervisor" ON public.payment_attachments;
CREATE POLICY "payment_attachments_insert_admin_supervisor"
  ON public.payment_attachments FOR INSERT
  TO authenticated
  WITH CHECK (public.has_fund_supervision('monthly'));

DROP POLICY IF EXISTS "payment_attachments_delete_admin_supervisor" ON public.payment_attachments;
CREATE POLICY "payment_attachments_delete_admin_supervisor"
  ON public.payment_attachments FOR DELETE
  TO authenticated
  USING (public.has_fund_supervision('monthly'));

-- 4.6 activity_logs policies (admin, supervisor, viewer read-only; inserts via triggers & server functions)
DROP POLICY IF EXISTS "activity_logs_select_active" ON public.activity_logs;
CREATE POLICY "activity_logs_select_active"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor', 'viewer']));

-- 4.7 password_recovery_requests policies (approved admins read non-sensitive columns only; all mutations via server API)
DROP POLICY IF EXISTS "password_recovery_admin_select" ON public.password_recovery_requests;
CREATE POLICY "password_recovery_admin_select"
  ON public.password_recovery_requests FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']));

DROP POLICY IF EXISTS "password_recovery_admin_update" ON public.password_recovery_requests;

-- ============================================================================
-- 5. SUPABASE STORAGE PRIVATE BUCKET & OBJECT ACCESS POLICIES
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'fund-attachments',
  'fund-attachments',
  FALSE,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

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

DROP POLICY IF EXISTS "fund_attachments_upload_admin_supervisor" ON storage.objects;
CREATE POLICY "fund_attachments_upload_admin_supervisor"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'fund-attachments'
    AND public.has_fund_supervision('monthly')
  );

DROP POLICY IF EXISTS "fund_attachments_delete_admin_supervisor" ON storage.objects;
CREATE POLICY "fund_attachments_delete_admin_supervisor"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'fund-attachments'
    AND public.has_fund_supervision('monthly')
  );

-- ============================================================================
-- 5b. RAMADAN COLLECTION FUND (10 BHD monthly default + per-subscriber settings)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ramadan_member_settings (
  member_id UUID PRIMARY KEY REFERENCES public.family_members(id) ON DELETE CASCADE,
  is_enrolled BOOLEAN NOT NULL DEFAULT true,
  monthly_amount NUMERIC(12, 3) NOT NULL DEFAULT 10
    CHECK (monthly_amount >= 0 AND monthly_amount <= 1000000),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.ramadan_member_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ramadan_settings_select_approved" ON public.ramadan_member_settings;
CREATE POLICY "ramadan_settings_select_approved"
  ON public.ramadan_member_settings FOR SELECT
  TO authenticated
  USING (
    public.has_any_role(ARRAY['admin', 'supervisor', 'viewer'])
    OR (
      public.has_any_role(ARRAY['member'])
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.linked_member_id = ramadan_member_settings.member_id
      )
    )
  );

DROP POLICY IF EXISTS "ramadan_settings_write_admin_supervisor" ON public.ramadan_member_settings;
CREATE POLICY "ramadan_settings_write_admin_supervisor"
  ON public.ramadan_member_settings FOR ALL
  TO authenticated
  USING (public.has_fund_supervision('ramadan'))
  WITH CHECK (public.has_fund_supervision('ramadan'));

CREATE TABLE IF NOT EXISTS public.ramadan_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.family_members(id) ON DELETE CASCADE,
  month_key TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  expected_amount NUMERIC(12, 3) NOT NULL DEFAULT 10
    CHECK (expected_amount >= 0 AND expected_amount <= 1000000),
  paid_amount NUMERIC(12, 3) NOT NULL DEFAULT 0
    CHECK (paid_amount >= 0 AND paid_amount <= 1000000),
  status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (status IN ('paid', 'partial', 'unpaid')),
  paid_date TEXT NOT NULL DEFAULT ''
    CHECK (paid_date = '' OR paid_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 160),
  last_reminded_at TIMESTAMPTZ,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ramadan_payments_member_month_unique UNIQUE (member_id, month_key)
);

ALTER TABLE public.ramadan_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ramadan_payments_select_approved" ON public.ramadan_payments;
CREATE POLICY "ramadan_payments_select_approved"
  ON public.ramadan_payments FOR SELECT
  TO authenticated
  USING (
    public.has_any_role(ARRAY['admin', 'supervisor', 'viewer'])
    OR (
      public.has_any_role(ARRAY['member'])
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = auth.uid()
          AND p.linked_member_id = ramadan_payments.member_id
      )
    )
  );

DROP POLICY IF EXISTS "ramadan_payments_write_admin_supervisor" ON public.ramadan_payments;
CREATE POLICY "ramadan_payments_write_admin_supervisor"
  ON public.ramadan_payments FOR ALL
  TO authenticated
  USING (public.has_fund_supervision('ramadan'))
  WITH CHECK (public.has_fund_supervision('ramadan'));

-- ============================================================================
-- 6. REALTIME PUBLICATION (Live Multi-User Synchronization)
-- ============================================================================

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'fund_settings',
    'family_members',
    'monthly_payments',
    'ramadan_member_settings',
    'ramadan_payments',
    'payment_attachments',
    'profiles',
    'activity_logs',
    'password_recovery_requests'
  ]
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END;
$$;

-- ============================================================================
-- 7. SECURE INITIAL ADMINISTRATOR PROMOTION PROCEDURE (Run Manually Once)
-- ============================================================================
-- Step 1: Register your administrator account through the app registration form
--         using your Bahrain mobile number (+973XXXXXXXX) and a strong password.
--         (It will be created safely with role='user' and account_status='pending'.)
-- Step 2: Run ONLY the following SQL statement in Supabase SQL Editor, replacing
--         '+97333000000' with your registered Bahrain mobile number:
--
--   UPDATE public.profiles
--   SET role = 'admin',
--       account_status = 'approved',
--       is_active = TRUE,
--       approved_at = NOW(),
--       status_reason = 'Initial administrator provisioned via Supabase SQL Editor'
--   WHERE phone = '+97333000000';
--
-- Alternatively, set ADMIN_BOOTSTRAP_SECRET in server environment variables and
-- invoke POST /api/auth/bootstrap-admin once while zero approved admins exist.
-- ============================================================================
