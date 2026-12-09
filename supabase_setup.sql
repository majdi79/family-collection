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

-- 1.1b Atomic One-Time Administrator Bootstrap State Table
CREATE TABLE IF NOT EXISTS public.system_bootstrap_state (
  id TEXT PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  initialized BOOLEAN NOT NULL DEFAULT FALSE,
  initialized_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  initialized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.system_bootstrap_state (id, initialized)
VALUES ('main', FALSE)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.system_bootstrap_state ENABLE ROW LEVEL SECURITY;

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

-- 1.7 Administrator-Managed Password Recovery Requests (zero SMS cost, no plaintext passwords)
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

-- 3.2 SECURITY DEFINER RBAC, Approval, Password-Change & Bootstrap helpers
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

-- Requires account_status = 'approved', is_active = TRUE, AND must_change_password = FALSE.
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

-- Atomic server-side bootstrap lock & session revocation (service_role ONLY)
CREATE OR REPLACE FUNCTION public.claim_admin_bootstrap_lock()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row_count INTEGER := 0;
BEGIN
  INSERT INTO public.system_bootstrap_state (id, initialized)
  VALUES ('main', FALSE)
  ON CONFLICT (id) DO NOTHING;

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

GRANT EXECUTE ON FUNCTION public.normalize_bahrain_digits(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_approved_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_account_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_any_role(TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_family_member(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_must_change_password() TO authenticated;

REVOKE ALL ON FUNCTION public.claim_admin_bootstrap_lock() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_admin_bootstrap_lock(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_admin_bootstrap_lock() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_revoke_user_sessions(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_admin_bootstrap_lock() TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_admin_bootstrap_lock(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_admin_bootstrap_lock() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_revoke_user_sessions(UUID) TO service_role;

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
-- Users can always read their OWN profile (so pending/rejected/suspended screens work),
-- while ONLY approved admins/supervisors can view other profiles.
DROP POLICY IF EXISTS "profiles_select_self_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_self_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.has_any_role(ARRAY['admin', 'supervisor']));

-- Approved users can only update non-privileged fields on their own profile;
-- role, account_status, is_active, approved_by, approved_at, and must_change_password are immutable by self.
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

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all"
  ON public.profiles FOR ALL
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']))
  WITH CHECK (public.has_any_role(ARRAY['admin']));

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
  USING (public.has_any_role(ARRAY['admin', 'supervisor']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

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
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

DROP POLICY IF EXISTS "family_members_update_admin_supervisor" ON public.family_members;
CREATE POLICY "family_members_update_admin_supervisor"
  ON public.family_members FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

DROP POLICY IF EXISTS "family_members_delete_admin_supervisor" ON public.family_members;
CREATE POLICY "family_members_delete_admin_supervisor"
  ON public.family_members FOR DELETE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']));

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
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

DROP POLICY IF EXISTS "monthly_payments_update_admin_supervisor" ON public.monthly_payments;
CREATE POLICY "monthly_payments_update_admin_supervisor"
  ON public.monthly_payments FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

DROP POLICY IF EXISTS "monthly_payments_delete_admin_supervisor" ON public.monthly_payments;
CREATE POLICY "monthly_payments_delete_admin_supervisor"
  ON public.monthly_payments FOR DELETE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']));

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
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']));

DROP POLICY IF EXISTS "payment_attachments_delete_admin_supervisor" ON public.payment_attachments;
CREATE POLICY "payment_attachments_delete_admin_supervisor"
  ON public.payment_attachments FOR DELETE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']));

-- 4.6 activity_logs policies (admin, supervisor, viewer read-only; inserts via triggers & server functions)
DROP POLICY IF EXISTS "activity_logs_select_active" ON public.activity_logs;
CREATE POLICY "activity_logs_select_active"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor', 'viewer']));

-- 4.7 password_recovery_requests policies (approved admins only; requests created via server API)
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
    AND public.has_any_role(ARRAY['admin', 'supervisor'])
  );

DROP POLICY IF EXISTS "fund_attachments_delete_admin_supervisor" ON storage.objects;
CREATE POLICY "fund_attachments_delete_admin_supervisor"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'fund-attachments'
    AND public.has_any_role(ARRAY['admin', 'supervisor'])
  );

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
