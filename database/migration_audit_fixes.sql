-- ============================================================================
-- SocietyConnect: Safe & Idempotent Audit Fix Migration
-- Review and execute this in Supabase Dashboard -> SQL Editor -> New Query
-- Preserves all existing tables and data; fixes RLS and helper RPC bugs.
-- ============================================================================

-- 1. Ensure has_active_admin() RPC exists for first-run admin setup checks
CREATE OR REPLACE FUNCTION public.has_active_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE role = 'admin' AND is_active = TRUE
  );
$$;
GRANT EXECUTE ON FUNCTION public.has_active_admin() TO anon, authenticated, service_role;

-- 2. Helper to look up the current user's flat_id under RLS
CREATE OR REPLACE FUNCTION public.current_user_flat()
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT flat_id FROM public.profiles WHERE id = auth.uid();
$$;
GRANT EXECUTE ON FUNCTION public.current_user_flat() TO anon, authenticated, service_role;

-- 2b. Ensure profiles_insert_own, otp_guard_admin_access, & cross-user notifications_insert_auth exist
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT WITH CHECK (
    id = auth.uid()
    AND (
      role IN ('resident', 'guard', 'staff')
      OR (role = 'admin' AND NOT public.has_active_admin())
    )
  );

DROP POLICY IF EXISTS "otp_service_only" ON public.otp_verifications;
DROP POLICY IF EXISTS "otp_guard_admin_access" ON public.otp_verifications;
CREATE POLICY "otp_guard_admin_access" ON public.otp_verifications
  FOR ALL USING (public.current_user_role() IN ('admin', 'guard'));

DROP POLICY IF EXISTS "notifications_own" ON public.notifications;
DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own" ON public.notifications
  FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own" ON public.notifications
  FOR UPDATE USING (user_id = auth.uid());
DROP POLICY IF EXISTS "notifications_insert_auth" ON public.notifications;
CREATE POLICY "notifications_insert_auth" ON public.notifications
  FOR INSERT WITH CHECK (auth.role() = 'authenticated');

-- 3. CRITICAL FIX: Qualify complaints.id in Staff RLS policies
-- Previously `ca.complaint_id = id` resolved unqualified `id` to `ca.id`,
-- preventing Maintenance Staff from reading or updating assigned complaints
-- when SUPABASE_SERVICE_ROLE_KEY is not configured.
DROP POLICY IF EXISTS "complaints_select" ON public.complaints;
CREATE POLICY "complaints_select" ON public.complaints FOR SELECT USING (
  resident_id = auth.uid()
  OR public.current_user_role() = 'admin'
  OR EXISTS (
    SELECT 1
    FROM public.complaint_assignments ca
    WHERE ca.complaint_id = complaints.id
      AND ca.staff_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "complaints_admin_staff_update" ON public.complaints;
CREATE POLICY "complaints_admin_staff_update" ON public.complaints FOR UPDATE USING (
  public.current_user_role() = 'admin'
  OR EXISTS (
    SELECT 1
    FROM public.complaint_assignments ca
    WHERE ca.complaint_id = complaints.id
      AND ca.staff_id = auth.uid()
  )
);

-- 4. CRITICAL FIX: Allow Residents to mark their own flat's Unpaid/Rejected bill
-- as 'Payment Submitted' when uploading a payment receipt (under RLS).
DROP POLICY IF EXISTS "bills_resident_submit" ON public.maintenance_bills;
CREATE POLICY "bills_resident_submit" ON public.maintenance_bills FOR UPDATE
  USING (
    public.current_user_role() = 'resident'
    AND flat_id = public.current_user_flat()
    AND status IN ('Unpaid', 'Rejected')
  )
  WITH CHECK (
    public.current_user_role() = 'resident'
    AND flat_id = public.current_user_flat()
    AND status = 'Payment Submitted'
  );

-- 5. Sync flat occupancy_status automatically when residents register or change flat
CREATE OR REPLACE FUNCTION public.sync_flat_occupancy_on_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.role = 'resident' AND NEW.flat_id IS NOT NULL AND NEW.is_active = TRUE THEN
    UPDATE public.flats SET occupancy_status = 'Occupied' WHERE id = NEW.flat_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_flat_occupancy_on_profile ON public.profiles;
CREATE TRIGGER trg_sync_flat_occupancy_on_profile
  AFTER INSERT OR UPDATE OF flat_id, role, is_active ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_flat_occupancy_on_profile();

-- Backfill existing flats that already have active residents
UPDATE public.flats f
SET occupancy_status = 'Occupied'
WHERE f.occupancy_status = 'Vacant'
  AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.flat_id = f.id
      AND p.role = 'resident'
      AND p.is_active = TRUE
  );

-- 6. Co-resident flat-level visibility for passes, walk-ins, logs, and receipts
DROP POLICY IF EXISTS "passes_resident_own" ON public.visitor_passes;
CREATE POLICY "passes_resident_own" ON public.visitor_passes FOR ALL USING (
  resident_id = auth.uid()
  OR (public.current_user_role() = 'resident' AND flat_id = public.current_user_flat())
  OR public.current_user_role() IN ('admin', 'guard')
);

DROP POLICY IF EXISTS "walkin_access" ON public.walkin_requests;
CREATE POLICY "walkin_access" ON public.walkin_requests FOR ALL USING (
  resident_id = auth.uid()
  OR guard_id = auth.uid()
  OR (public.current_user_role() = 'resident' AND flat_id = public.current_user_flat())
  OR public.current_user_role() IN ('admin', 'guard')
);

DROP POLICY IF EXISTS "visitor_logs_access" ON public.visitor_logs;
CREATE POLICY "visitor_logs_access" ON public.visitor_logs FOR SELECT USING (
  resident_id = auth.uid()
  OR (public.current_user_role() = 'resident' AND flat_id = public.current_user_flat())
  OR public.current_user_role() IN ('admin', 'guard')
);

DROP POLICY IF EXISTS "receipts_select" ON public.payment_receipts;
CREATE POLICY "receipts_select" ON public.payment_receipts FOR SELECT USING (
  resident_id = auth.uid()
  OR (public.current_user_role() = 'resident' AND flat_id = public.current_user_flat())
  OR public.current_user_role() = 'admin'
);
