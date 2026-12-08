-- ============================================================================
-- Migration 002: Private Storage Bucket, Storage RLS Policies & Realtime
-- ============================================================================

-- 1. Create private bucket for payment receipts & member documents (10 MB max)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'fund-documents',
  'fund-documents',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

-- 2. Private Storage Access Policies
DROP POLICY IF EXISTS "fund_documents_storage_select" ON storage.objects;
CREATE POLICY "fund_documents_storage_select"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'fund-documents'
    AND public.is_active_user()
  );

DROP POLICY IF EXISTS "fund_documents_storage_insert" ON storage.objects;
CREATE POLICY "fund_documents_storage_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'fund-documents'
    AND public.has_any_role(ARRAY['admin', 'supervisor', 'staff'])
  );

DROP POLICY IF EXISTS "fund_documents_storage_delete" ON storage.objects;
CREATE POLICY "fund_documents_storage_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'fund-documents'
    AND (
      public.has_any_role(ARRAY['admin', 'supervisor'])
      OR (public.has_any_role(ARRAY['staff']) AND owner = auth.uid())
    )
  );

-- 3. Enable Supabase Realtime publication for live multi-device synchronization
DO $$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'fund_settings',
    'family_members',
    'monthly_payments',
    'payment_documents',
    'activity_logs',
    'profiles'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
    END IF;
  END LOOP;
END $$;
