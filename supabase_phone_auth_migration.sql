-- ============================================================================
-- صندوق العائلة — Incremental Migration for Free Phone + Password Auth,
-- Account Approval Workflow, Admin Password Recovery & Strict RLS
-- File Location: /supabase_phone_auth_migration.sql
-- Execute in: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- Safe & idempotent: preserves all existing family records, payments,
-- attachments, activity logs, and existing approved/active user accounts.
-- ============================================================================

-- 1. Extend public.profiles with approval workflow & password change flags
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

-- Migrate existing accounts safely so current active admins/users keep access
UPDATE public.profiles
SET account_status = CASE WHEN is_active = TRUE THEN 'approved' ELSE 'suspended' END,
    approved_at = CASE WHEN is_active = TRUE AND approved_at IS NULL THEN created_at ELSE approved_at END
WHERE account_status = 'pending'
  AND (is_active = TRUE OR role IN ('admin', 'supervisor'));

-- Enforce default FALSE on is_active for newly inserted unapproved accounts
ALTER TABLE public.profiles
  ALTER COLUMN is_active SET DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_account_status_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_account_status_check
      CHECK (account_status IN ('pending', 'approved', 'rejected', 'suspended'));
  END IF;
END;
$$;

-- Normalize existing Bahrain 8-digit phone numbers on profiles to +973XXXXXXXX
UPDATE public.profiles
SET phone = '+973' || regexp_replace(phone, '[^0-9]', '', 'g')
WHERE phone <> ''
  AND regexp_replace(phone, '[^0-9]', '', 'g') ~ '^[1-9][0-9]{7}$';

UPDATE public.profiles
SET phone = '+' || regexp_replace(phone, '[^0-9]', '', 'g')
WHERE phone <> ''
  AND left(phone, 1) <> '+'
  AND regexp_replace(phone, '[^0-9]', '', 'g') ~ '^973[1-9][0-9]{7}$';

-- Enforce unique normalized phone numbers across profiles
CREATE INDEX IF NOT EXISTS idx_profiles_account_status ON public.profiles(account_status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_phone_unique
  ON public.profiles(phone)
  WHERE phone <> '';

-- 2. Create Administrator-Managed Password Recovery Requests table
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

-- 3. Update RBAC & Approval Helper Functions (enforce account_status = 'approved')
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

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_account_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_must_change_password() TO authenticated;

-- 4. Update handle_new_user() trigger: REMOVE automatic first-user admin assignment
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_requested_role TEXT;
  v_requested_status TEXT;
  v_assigned_role TEXT := 'user';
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
    IF v_requested_role IN ('admin', 'supervisor', 'user') THEN
      v_assigned_role := v_requested_role;
    END IF;
    IF v_requested_status IN ('pending', 'approved', 'rejected', 'suspended') THEN
      v_assigned_status := v_requested_status;
    ELSE
      v_assigned_status := 'approved';
    END IF;
    v_is_active := (v_assigned_status = 'approved');
  ELSE
    v_assigned_role := 'user';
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

-- 5. Harden RLS policies on profiles & password_recovery_requests
ALTER TABLE public.password_recovery_requests ENABLE ROW LEVEL SECURITY;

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
  );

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

-- 6. Add password_recovery_requests to Supabase Realtime publication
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

-- ============================================================================
-- SECURE INITIAL ADMIN PROMOTION (If no admin exists yet)
-- Replace +97333000000 with the registered Bahrain mobile number of the admin:
--
--   UPDATE public.profiles
--   SET role = 'admin',
--       account_status = 'approved',
--       is_active = TRUE,
--       approved_at = NOW(),
--       status_reason = 'Initial administrator provisioned via SQL Editor'
--   WHERE phone = '+97333000000';
-- ============================================================================
