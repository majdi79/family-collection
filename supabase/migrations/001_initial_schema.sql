-- ============================================================================
-- Migration 001: Core Schema, Relationships, Indexes, RBAC RLS & Audit Triggers
-- Application: صندوق العائلة (Family Monthly Fund Tracker - BHD)
-- Target: Supabase PostgreSQL 15+
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------

-- 1.1 User Profiles & Roles (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL UNIQUE CHECK (char_length(trim(username)) BETWEEN 2 AND 80),
  full_name text NOT NULL DEFAULT '' CHECK (char_length(full_name) <= 100),
  email text,
  phone text,
  role text NOT NULL DEFAULT 'readonly' CHECK (role IN ('admin', 'supervisor', 'staff', 'readonly')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_active ON public.profiles(is_active);

-- 1.2 Fund Settings (Singleton configuration for the family fund)
CREATE TABLE IF NOT EXISTS public.fund_settings (
  id text PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  fund_name text NOT NULL DEFAULT 'صندوق العائلة' CHECK (char_length(trim(fund_name)) BETWEEN 1 AND 80),
  currency text NOT NULL DEFAULT 'د.ب' CHECK (currency = 'د.ب'),
  reminder_template text NOT NULL DEFAULT E'السلام عليكم {الاسم}،\nنود تذكيرك بلطف باشتراك {اسم_الصندوق} لشهر {الشهر}.\nالمبلغ المقرر: {المبلغ_المقرر}\nالمتبقي للدفع: {المتبقي}\nجزاك الله خيراً على التزامك وتعاونك.'
    CHECK (char_length(reminder_template) <= 600),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.fund_settings (id)
VALUES ('main')
ON CONFLICT (id) DO NOTHING;

-- 1.3 Family Members
CREATE TABLE IF NOT EXISTS public.family_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_key text UNIQUE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  phone text NOT NULL DEFAULT '' CHECK (phone ~ '^[0-9+\-\s()]{0,24}$'),
  relation text NOT NULL DEFAULT '' CHECK (char_length(relation) <= 40),
  monthly_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (monthly_amount >= 0 AND monthly_amount <= 1000000),
  start_month text NOT NULL CHECK (start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_members_name ON public.family_members(name);
CREATE INDEX IF NOT EXISTS idx_family_members_active_start ON public.family_members(is_active, start_month);

-- 1.4 Monthly Payments (Unique per member + month_key to prevent duplicates)
CREATE TABLE IF NOT EXISTS public.monthly_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.family_members(id) ON DELETE CASCADE,
  month_key text NOT NULL CHECK (month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  expected_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (expected_amount >= 0 AND expected_amount <= 1000000),
  paid_amount numeric(12, 3) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0 AND paid_amount <= 1000000),
  status text NOT NULL CHECK (status IN ('paid', 'partial', 'unpaid')),
  paid_date date,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 160),
  last_reminded_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_monthly_payments_member_month UNIQUE (member_id, month_key)
);

CREATE INDEX IF NOT EXISTS idx_monthly_payments_month_key ON public.monthly_payments(month_key);
CREATE INDEX IF NOT EXISTS idx_monthly_payments_member_id ON public.monthly_payments(member_id);
CREATE INDEX IF NOT EXISTS idx_monthly_payments_status ON public.monthly_payments(status);

-- 1.5 Payment & Member Documents (Metadata for Private Supabase Storage files)
CREATE TABLE IF NOT EXISTS public.payment_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid REFERENCES public.family_members(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.monthly_payments(id) ON DELETE SET NULL,
  month_key text CHECK (month_key IS NULL OR month_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 120),
  storage_bucket text NOT NULL DEFAULT 'fund-documents',
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 180),
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  file_size bigint NOT NULL CHECK (file_size > 0 AND file_size <= 10485760),
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payment_documents_member_id ON public.payment_documents(member_id);
CREATE INDEX IF NOT EXISTS idx_payment_documents_payment_id ON public.payment_documents(payment_id);
CREATE INDEX IF NOT EXISTS idx_payment_documents_created_at ON public.payment_documents(created_at DESC);

-- 1.6 Activity Logs (Immutable Audit Trail)
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_username text NOT NULL DEFAULT 'system',
  actor_role text NOT NULL DEFAULT 'system',
  action text NOT NULL CHECK (action IN ('create', 'update', 'delete', 'upload', 'backup', 'restore', 'migrate', 'role_change')),
  entity_type text NOT NULL CHECK (char_length(entity_type) BETWEEN 1 AND 60),
  entity_id text NOT NULL,
  entity_label text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON public.activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_entity ON public.activity_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_actor ON public.activity_logs(actor_id);

-- ----------------------------------------------------------------------------
-- 2. Security Helper Functions (SECURITY DEFINER with locked search_path)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid() AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_any_role(allowed_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = ANY(allowed_roles), false);
$$;

-- ----------------------------------------------------------------------------
-- 3. Automatic Timestamp, User Provisioning & Audit Triggers
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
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

-- Automatically provision a public.profiles row when a new auth.users account is created.
-- The very first user in the database is promoted to 'admin' safely via advisory transaction lock.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_count integer;
  v_requested_role text;
  v_final_role text;
  v_username text;
  v_full_name text;
BEGIN
  PERFORM pg_advisory_xact_lock(79234101);

  SELECT count(*) INTO v_existing_count FROM public.profiles;

  v_requested_role := NULLIF(trim(COALESCE(NEW.raw_app_meta_data ->> 'role', '')), '');
  IF v_requested_role IN ('admin', 'supervisor', 'staff', 'readonly') THEN
    v_final_role := v_requested_role;
  ELSIF v_existing_count = 0 THEN
    v_final_role := 'admin';
  ELSE
    v_final_role := 'readonly';
  END IF;

  v_username := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'username'), ''),
    NULLIF(trim(NEW.phone), ''),
    NULLIF(replace(lower(COALESCE(NEW.email, '')), '@familyfund.local', ''), ''),
    'user_' || left(NEW.id::text, 8)
  );

  -- Guarantee unique username even if a collision occurs
  IF EXISTS (SELECT 1 FROM public.profiles WHERE username = v_username) THEN
    v_username := left(v_username, 68) || '_' || left(NEW.id::text, 6);
  END IF;

  v_full_name := COALESCE(NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''), v_username);

  INSERT INTO public.profiles (id, username, full_name, email, phone, role, is_active)
  VALUES (
    NEW.id,
    v_username,
    v_full_name,
    CASE WHEN NEW.email IS NOT NULL AND NEW.email NOT LIKE '%@familyfund.local' THEN NEW.email ELSE NULL END,
    NULLIF(trim(COALESCE(NEW.phone, '')), ''),
    v_final_role,
    true
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Generic audit trail trigger for core tables
CREATE OR REPLACE FUNCTION public.record_table_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_username text := 'system';
  v_actor_role text := 'system';
  v_action text;
  v_entity_id text;
  v_entity_label text := '';
  v_summary text := '';
  v_old_json jsonb := NULL;
  v_new_json jsonb := NULL;
BEGIN
  v_actor_id := auth.uid();

  IF v_actor_id IS NOT NULL THEN
    SELECT username, role
    INTO v_actor_username, v_actor_role
    FROM public.profiles
    WHERE id = v_actor_id;

    v_actor_username := COALESCE(v_actor_username, 'user');
    v_actor_role := COALESCE(v_actor_role, 'unknown');
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_action := CASE WHEN TG_TABLE_NAME = 'payment_documents' THEN 'upload' ELSE 'create' END;
    v_new_json := to_jsonb(NEW);
    v_entity_id := COALESCE(v_new_json ->> 'id', 'main');
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := CASE
      WHEN TG_TABLE_NAME = 'profiles' AND (OLD.role IS DISTINCT FROM NEW.role) THEN 'role_change'
      ELSE 'update'
    END;
    v_old_json := to_jsonb(OLD);
    v_new_json := to_jsonb(NEW);
    v_entity_id := COALESCE(v_new_json ->> 'id', 'main');
  ELSIF TG_OP = 'DELETE' THEN
    v_action := 'delete';
    v_old_json := to_jsonb(OLD);
    v_entity_id := COALESCE(v_old_json ->> 'id', 'main');
  END IF;

  IF TG_TABLE_NAME = 'family_members' THEN
    v_entity_label := COALESCE(v_new_json ->> 'name', v_old_json ->> 'name', '');
    v_summary := CASE TG_OP
      WHEN 'INSERT' THEN 'إضافة فرد جديد: ' || v_entity_label
      WHEN 'UPDATE' THEN 'تعديل بيانات الفرد: ' || v_entity_label
      WHEN 'DELETE' THEN 'حذف الفرد: ' || v_entity_label
    END;
  ELSIF TG_TABLE_NAME = 'monthly_payments' THEN
    v_entity_label := COALESCE(v_new_json ->> 'month_key', v_old_json ->> 'month_key', '');
    v_summary := CASE TG_OP
      WHEN 'INSERT' THEN 'تسجيل دفعة شهر ' || v_entity_label || ' (' || COALESCE(v_new_json ->> 'paid_amount', '0') || ' د.ب)'
      WHEN 'UPDATE' THEN 'تحديث دفعة شهر ' || v_entity_label || ' (' || COALESCE(v_new_json ->> 'paid_amount', '0') || ' د.ب)'
      WHEN 'DELETE' THEN 'حذف سجل دفعة شهر ' || v_entity_label
    END;
  ELSIF TG_TABLE_NAME = 'fund_settings' THEN
    v_entity_label := COALESCE(v_new_json ->> 'fund_name', 'إعدادات الصندوق');
    v_summary := 'تحديث إعدادات الصندوق: ' || v_entity_label;
  ELSIF TG_TABLE_NAME = 'payment_documents' THEN
    v_entity_label := COALESCE(v_new_json ->> 'title', v_old_json ->> 'title', '');
    v_summary := CASE TG_OP
      WHEN 'INSERT' THEN 'رفع مستند/إيصال: ' || v_entity_label
      WHEN 'DELETE' THEN 'حذف مستند/إيصال: ' || v_entity_label
      ELSE 'تحديث مستند: ' || v_entity_label
    END;
  ELSIF TG_TABLE_NAME = 'profiles' THEN
    v_entity_label := COALESCE(v_new_json ->> 'username', v_old_json ->> 'username', '');
    v_summary := CASE
      WHEN TG_OP = 'UPDATE' AND (OLD.role IS DISTINCT FROM NEW.role)
        THEN 'تغيير صلاحية المستخدم ' || v_entity_label || ' إلى ' || NEW.role
      ELSE 'تحديث ملف المستخدم ' || v_entity_label
    END;
  END IF;

  INSERT INTO public.activity_logs (
    actor_id,
    actor_username,
    actor_role,
    action,
    entity_type,
    entity_id,
    entity_label,
    summary,
    old_data,
    new_data
  ) VALUES (
    v_actor_id,
    v_actor_username,
    v_actor_role,
    v_action,
    TG_TABLE_NAME,
    v_entity_id,
    v_entity_label,
    v_summary,
    v_old_json,
    v_new_json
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

DROP TRIGGER IF EXISTS trg_audit_fund_settings ON public.fund_settings;
CREATE TRIGGER trg_audit_fund_settings
  AFTER UPDATE ON public.fund_settings
  FOR EACH ROW EXECUTE FUNCTION public.record_table_activity();

DROP TRIGGER IF EXISTS trg_audit_payment_documents ON public.payment_documents;
CREATE TRIGGER trg_audit_payment_documents
  AFTER INSERT OR DELETE ON public.payment_documents
  FOR EACH ROW EXECUTE FUNCTION public.record_table_activity();

DROP TRIGGER IF EXISTS trg_audit_profiles ON public.profiles;
CREATE TRIGGER trg_audit_profiles
  AFTER UPDATE ON public.profiles
  FOR EACH ROW
  WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.is_active IS DISTINCT FROM NEW.is_active)
  EXECUTE FUNCTION public.record_table_activity();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) Policies
-- ----------------------------------------------------------------------------

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fund_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monthly_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

-- 4.1 profiles policies
DROP POLICY IF EXISTS "profiles_select_self_or_managers" ON public.profiles;
CREATE POLICY "profiles_select_self_or_managers"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.has_any_role(ARRAY['admin', 'supervisor'])
  );

DROP POLICY IF EXISTS "profiles_update_self_limited" ON public.profiles;
CREATE POLICY "profiles_update_self_limited"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = auth.uid() AND is_active = true)
  WITH CHECK (
    id = auth.uid()
    AND role = (SELECT p.role FROM public.profiles p WHERE p.id = auth.uid())
    AND is_active = (SELECT p.is_active FROM public.profiles p WHERE p.id = auth.uid())
  );

DROP POLICY IF EXISTS "profiles_admin_all" ON public.profiles;
CREATE POLICY "profiles_admin_all"
  ON public.profiles FOR ALL
  TO authenticated
  USING (public.has_any_role(ARRAY['admin']))
  WITH CHECK (public.has_any_role(ARRAY['admin']));

-- 4.2 fund_settings policies
DROP POLICY IF EXISTS "fund_settings_select_active" ON public.fund_settings;
CREATE POLICY "fund_settings_select_active"
  ON public.fund_settings FOR SELECT
  TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "fund_settings_update_managers" ON public.fund_settings;
CREATE POLICY "fund_settings_update_managers"
  ON public.fund_settings FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor']) AND currency = 'د.ب');

-- 4.3 family_members policies
DROP POLICY IF EXISTS "family_members_select_active" ON public.family_members;
CREATE POLICY "family_members_select_active"
  ON public.family_members FOR SELECT
  TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "family_members_insert_staff_plus" ON public.family_members;
CREATE POLICY "family_members_insert_staff_plus"
  ON public.family_members FOR INSERT
  TO authenticated
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']));

DROP POLICY IF EXISTS "family_members_update_staff_plus" ON public.family_members;
CREATE POLICY "family_members_update_staff_plus"
  ON public.family_members FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']));

DROP POLICY IF EXISTS "family_members_delete_managers" ON public.family_members;
CREATE POLICY "family_members_delete_managers"
  ON public.family_members FOR DELETE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']));

-- 4.4 monthly_payments policies
DROP POLICY IF EXISTS "monthly_payments_select_active" ON public.monthly_payments;
CREATE POLICY "monthly_payments_select_active"
  ON public.monthly_payments FOR SELECT
  TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "monthly_payments_insert_staff_plus" ON public.monthly_payments;
CREATE POLICY "monthly_payments_insert_staff_plus"
  ON public.monthly_payments FOR INSERT
  TO authenticated
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']));

DROP POLICY IF EXISTS "monthly_payments_update_staff_plus" ON public.monthly_payments;
CREATE POLICY "monthly_payments_update_staff_plus"
  ON public.monthly_payments FOR UPDATE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']))
  WITH CHECK (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']));

DROP POLICY IF EXISTS "monthly_payments_delete_managers" ON public.monthly_payments;
CREATE POLICY "monthly_payments_delete_managers"
  ON public.monthly_payments FOR DELETE
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor']));

-- 4.5 payment_documents policies
DROP POLICY IF EXISTS "payment_documents_select_active" ON public.payment_documents;
CREATE POLICY "payment_documents_select_active"
  ON public.payment_documents FOR SELECT
  TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS "payment_documents_insert_staff_plus" ON public.payment_documents;
CREATE POLICY "payment_documents_insert_staff_plus"
  ON public.payment_documents FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_any_role(ARRAY['admin', 'supervisor', 'staff'])
    AND uploaded_by = auth.uid()
  );

DROP POLICY IF EXISTS "payment_documents_delete_managers_or_owner" ON public.payment_documents;
CREATE POLICY "payment_documents_delete_managers_or_owner"
  ON public.payment_documents FOR DELETE
  TO authenticated
  USING (
    public.has_any_role(ARRAY['admin', 'supervisor'])
    OR (public.has_any_role(ARRAY['staff']) AND uploaded_by = auth.uid())
  );

-- 4.6 activity_logs policies (Read-only from client; writes come from DB triggers or server service role)
DROP POLICY IF EXISTS "activity_logs_select_staff_plus" ON public.activity_logs;
CREATE POLICY "activity_logs_select_staff_plus"
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.has_any_role(ARRAY['admin', 'supervisor', 'staff']));
