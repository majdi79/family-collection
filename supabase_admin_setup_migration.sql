-- ============================================================================
-- صندوق العائلة (Family Monthly Fund) — Incremental Admin Setup, 4-Role RBAC,
-- Atomic Bootstrap Lock, Backend Password-Change Enforcement & Session Revocation
-- File Location: /supabase_admin_setup_migration.sql
-- Execute in: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Safe & non-destructive: preserves ALL existing family members, payments,
-- attachments, reports, activity logs, and active user accounts.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Extend public.profiles for 4 roles (admin, supervisor, member, viewer),
--    deactivated status, linked family member, and session revocation timestamp
-- ----------------------------------------------------------------------------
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

-- Drop old CHECK constraints on role & account_status (if present) so we can expand them safely
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%role%'
        OR pg_get_constraintdef(oid) ILIKE '%account_status%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;
END;
$$;

-- Migrate legacy 'user' role values to 'viewer' without losing any access
UPDATE public.profiles
SET role = 'viewer'
WHERE role = 'user' OR role IS NULL;

-- Ensure existing active accounts stay approved
UPDATE public.profiles
SET
  account_status = 'approved',
  approved_at = COALESCE(approved_at, created_at, NOW())
WHERE is_active = TRUE
  AND (account_status IS NULL OR account_status = 'pending');

-- Add updated CHECK constraints
ALTER TABLE public.profiles
  ALTER COLUMN role SET DEFAULT 'viewer';

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('admin', 'supervisor', 'member', 'viewer'));

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_account_status_check
  CHECK (account_status IN ('pending', 'approved', 'rejected', 'suspended', 'deactivated'));

-- Normalize any existing Bahrain phone numbers to +973XXXXXXXX where unambiguous
UPDATE public.profiles
SET phone = '+973' || regexp_replace(phone, '[^0-9]', '', 'g')
WHERE phone ~ '^[0-9]{8}$';

UPDATE public.profiles
SET phone = '+' || regexp_replace(phone, '[^0-9]', '', 'g')
WHERE phone ~ '^973[0-9]{8}$';

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_active ON public.profiles(is_active);
CREATE INDEX IF NOT EXISTS idx_profiles_account_status ON public.profiles(account_status);
CREATE INDEX IF NOT EXISTS idx_profiles_linked_member ON public.profiles(linked_member_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_phone_unique
  ON public.profiles(phone)
  WHERE phone <> '';

-- ----------------------------------------------------------------------------
-- 2. Atomic One-Time Administrator Bootstrap State Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.system_bootstrap_state (
  id TEXT PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  initialized BOOLEAN NOT NULL DEFAULT FALSE,
  initialized_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  initialized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed singleton row; if an approved active admin already exists, lock immediately
INSERT INTO public.system_bootstrap_state (id, initialized, initialized_by, initialized_at)
SELECT
  'main',
  EXISTS (
    SELECT 1 FROM public.profiles
    WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
  ),
  (
    SELECT id FROM public.profiles
    WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
    ORDER BY created_at ASC
    LIMIT 1
  ),
  CASE
    WHEN EXISTS (
      SELECT 1 FROM public.profiles
      WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
    ) THEN NOW()
    ELSE NULL
  END
ON CONFLICT (id) DO UPDATE SET
  initialized = CASE
    WHEN public.system_bootstrap_state.initialized = TRUE THEN TRUE
    ELSE EXCLUDED.initialized
  END,
  initialized_by = COALESCE(public.system_bootstrap_state.initialized_by, EXCLUDED.initialized_by),
  initialized_at = COALESCE(public.system_bootstrap_state.initialized_at, EXCLUDED.initialized_at);

ALTER TABLE public.system_bootstrap_state ENABLE ROW LEVEL SECURITY;

-- No direct browser access to bootstrap state (managed strictly by server API with service_role)
DROP POLICY IF EXISTS "bootstrap_state_deny_client" ON public.system_bootstrap_state;

-- Atomic server-side claim & rollback functions (executable ONLY by service_role)
CREATE OR REPLACE FUNCTION public.claim_admin_bootstrap_lock()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row_count INTEGER := 0;
BEGIN
  -- Ensure singleton state row exists before acquiring exclusive row lock
  INSERT INTO public.system_bootstrap_state (id, initialized)
  VALUES ('main', FALSE)
  ON CONFLICT (id) DO NOTHING;

  -- Serialize concurrent bootstrap attempts using row-level lock
  PERFORM 1 FROM public.system_bootstrap_state WHERE id = 'main' FOR UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.system_bootstrap_state
    WHERE id = 'main' AND initialized = TRUE
  ) THEN
    RETURN FALSE;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles
    WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
  ) THEN
    UPDATE public.system_bootstrap_state
    SET initialized = TRUE, initialized_at = COALESCE(initialized_at, NOW()), updated_at = NOW()
    WHERE id = 'main';
    RETURN FALSE;
  END IF;

  UPDATE public.system_bootstrap_state
  SET initialized = TRUE, initialized_at = NOW(), updated_at = NOW()
  WHERE id = 'main' AND initialized = FALSE;

  GET DIAGNOSTICS v_row_count = ROW_COUNT;
  RETURN v_row_count = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_admin_bootstrap_lock(p_admin_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.system_bootstrap_state
  SET initialized = TRUE,
      initialized_by = p_admin_id,
      initialized_at = COALESCE(initialized_at, NOW()),
      updated_at = NOW()
  WHERE id = 'main';
END;
$$;

CREATE OR REPLACE FUNCTION public.release_admin_bootstrap_lock()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE role = 'admin' AND account_status = 'approved' AND is_active = TRUE
  ) THEN
    UPDATE public.system_bootstrap_state
    SET initialized = FALSE,
        initialized_by = NULL,
        initialized_at = NULL,
        updated_at = NOW()
    WHERE id = 'main';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_admin_bootstrap_lock() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_admin_bootstrap_lock(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_admin_bootstrap_lock() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_bootstrap_lock() TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_admin_bootstrap_lock(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_admin_bootstrap_lock() TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Server-Only Session Revocation RPC (deletes active GoTrue sessions & tokens)
-- ----------------------------------------------------------------------------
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
  SET sessions_revoked_at = NOW()
  WHERE id = p_target_user_id;

  RETURN v_deleted_sessions;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_revoke_user_sessions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_user_sessions(UUID) TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Ensure password_recovery_requests table exists
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.password_recovery_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  submitted_full_name TEXT NOT NULL CHECK (char_length(trim(submitted_full_name)) BETWEEN 1 AND 80),
  submitted_phone TEXT NOT NULL CHECK (submitted_phone ~ '^\+973[1-9][0-9]{7}$'),
  verification_code TEXT NOT NULL CHECK (char_length(verification_code) BETWEEN 4 AND 16),
  identity_note TEXT NOT NULL DEFAULT '' CHECK (char_length(identity_note) <= 240),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'completed', 'rejected', 'expired')),
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT NOT NULL DEFAULT '' CHECK (char_length(resolution_note) <= 240),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_recovery_status_created
  ON public.password_recovery_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_password_recovery_phone
  ON public.password_recovery_requests(submitted_phone, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Backend-Enforced Approval, Password-Change & 4-Role RLS Helper Functions
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalize_bahrain_digits(p_phone TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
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

-- Enforces approved status, active flag, AND must_change_password = FALSE at DB layer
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

-- Member role access check: admins/supervisors/viewers see all family records;
-- 'member' role sees ONLY their linked family_member record (by linked_member_id or normalized phone).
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
      AND (
        p.role IN ('admin', 'supervisor', 'viewer')
        OR (
          p.role = 'member'
          AND (
            p.linked_member_id = p_member_id
            OR (
              public.normalize_bahrain_digits(p.phone) <> ''
              AND public.normalize_bahrain_digits(p.phone) = public.normalize_bahrain_digits(p_member_phone)
            )
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.clear_must_change_password()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  UPDATE public.profiles
  SET must_change_password = FALSE
  WHERE id = auth.uid();
END;
$$;

GRANT EXECUTE ON FUNCTION public.normalize_bahrain_digits(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_account_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_any_role(TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_family_member(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_must_change_password() TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Update handle_new_user() trigger (default role='viewer', status='pending',
--    NO automatic first-user admin grant)
-- ----------------------------------------------------------------------------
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
    id, username, email, full_name, phone, role, account_status, is_active, approved_at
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

-- ----------------------------------------------------------------------------
-- 7. Refresh RLS Policies Across All Tables & Storage for 4-Role Isolation +
--    Backend Enforcement of Approval & Password-Change Requirement
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fund_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_recovery_requests ENABLE ROW LEVEL SECURITY;

-- profiles: always allow self-read so pending/suspended/must_change_password gates work
DROP POLICY IF EXISTS "profiles_select_self_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_self_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.has_any_role(ARRAY['admin', 'supervisor']));

DROP POLICY IF EXISTS "profiles_update_self_safe" ON public.profiles;
CREATE POLICY "profiles_update_self_safe"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND public.is_approved_user())
  WITH CHECK (
    id = auth.uid()
    AND role = public.current_user_role()
    AND account_status = public.current_user_account_status()
    AND is_active = public.is_approved_user()
    AND must_change_password = FALSE
  );

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all"
  ON public.profiles FOR ALL
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']))
  WITH CHECK (public.has_any_role(ARRAY['admin']));

-- fund_settings
DROP POLICY IF EXISTS "fund_settings_select_active" ON public.fund_settings;
CREATE POLICY "fund_settings_select_active"
  ON public.fund_settings FOR SELECT
  TO authenticated
  USING (public.is_approved_user());

DROP POLICY IF EXISTS "fund_settings_update_admin_supervisor" ON public.fund_settings;
CREATE POLICY "fund_settings_update_admin_supervisor"
  ON public.fund_settings FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

-- family_members (scoped for 'member' role to their own record)
DROP POLICY IF EXISTS "family_members_select_active" ON public.family_members;
CREATE POLICY "family_members_select_active"
  ON public.family_members FOR SELECT
  TO authenticated
  USING (public.can_access_family_member(id, phone));

-- monthly_payments (scoped for 'member' role to their own payments)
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

-- payment_attachments (scoped for 'member' role to their own attachments)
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

-- activity_logs (restricted to admin, supervisor, viewer — not member)
DROP POLICY IF EXISTS "activity_logs_select_active" ON public.activity_logs;
CREATE POLICY "activity_logs_select_active"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor', 'viewer']));

-- password_recovery_requests (approved admins only)
DROP POLICY IF EXISTS "password_recovery_admin_select" ON public.password_recovery_requests;
CREATE POLICY "password_recovery_admin_select"
  ON public.password_recovery_requests FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']));

DROP POLICY IF EXISTS "password_recovery_admin_update" ON public.password_recovery_requests;
CREATE POLICY "password_recovery_admin_update"
  ON public.password_recovery_requests FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']))
  WITH CHECK (public.has_any_role(ARRAY['admin']));

-- storage.objects (private fund-attachments bucket scoped for 'member' role)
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

-- Ensure Realtime includes password_recovery_requests
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'password_recovery_requests'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.password_recovery_requests;
  END IF;
END;
$$;
