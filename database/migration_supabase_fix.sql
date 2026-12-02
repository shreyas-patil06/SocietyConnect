-- ============================================================================
-- SocietyConnect: Supabase Fix & Feature Extension Migration
-- Run this in Supabase Dashboard -> SQL Editor -> New Query
-- Safe & Idempotent: preserves all existing tables and data.
-- ============================================================================

-- 1. Grant schema, table, sequence, and function privileges to Supabase API roles
-- (Fixes "42501: permission denied for table ..." when querying via API keys)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT USAGE, SELECT ON SEQUENCES TO anon, authenticated, service_role;

-- 2. Add profile photo column to existing profiles table
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '';

-- 3. Ensure profile self-insert, self-update role lock, & visitor/storage policies exist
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

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT WITH CHECK (
    id = auth.uid()
    AND (
      role IN ('resident', 'guard', 'staff')
      OR (role = 'admin' AND NOT public.has_active_admin())
    )
  );

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid() AND role = public.current_user_role());

DROP POLICY IF EXISTS "profiles_read_own_or_staff" ON public.profiles;
CREATE POLICY "profiles_read_own_or_staff" ON public.profiles
  FOR SELECT USING (
    id = auth.uid()
    OR public.current_user_role() IN ('admin', 'guard', 'staff')
    OR (public.current_user_role() = 'resident' AND society_id = public.current_user_society())
  );

DROP POLICY IF EXISTS "visitors_access" ON public.visitors;
CREATE POLICY "visitors_access" ON public.visitors
  FOR ALL USING (public.current_user_role() IN ('admin', 'guard', 'resident'));

-- Allow guards/admins to manage OTP records when using authenticated JWT
DROP POLICY IF EXISTS "otp_service_only" ON public.otp_verifications;
DROP POLICY IF EXISTS "otp_guard_admin_access" ON public.otp_verifications;
CREATE POLICY "otp_guard_admin_access" ON public.otp_verifications
  FOR ALL USING (public.current_user_role() IN ('admin', 'guard'));

-- Allow authenticated users to create notifications for society workflows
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

-- 4. Facilities & Facility Bookings Tables
CREATE TABLE IF NOT EXISTS public.facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  society_id UUID NOT NULL REFERENCES public.societies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 20,
  booking_fee NUMERIC(10, 2) NOT NULL DEFAULT 0,
  open_hours TEXT NOT NULL DEFAULT '06:00 AM - 10:00 PM',
  status TEXT NOT NULL DEFAULT 'Available' CHECK (status IN ('Available', 'Maintenance', 'Closed')),
  image_url TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.facility_bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  society_id UUID NOT NULL REFERENCES public.societies(id) ON DELETE CASCADE,
  facility_id UUID NOT NULL REFERENCES public.facilities(id) ON DELETE CASCADE,
  flat_id UUID NOT NULL REFERENCES public.flats(id) ON DELETE CASCADE,
  resident_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  booking_date DATE NOT NULL,
  time_slot TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'Resident Event',
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  admin_remarks TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Parcel Management Table
CREATE TABLE IF NOT EXISTS public.parcels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  society_id UUID NOT NULL REFERENCES public.societies(id) ON DELETE CASCADE,
  flat_id UUID NOT NULL REFERENCES public.flats(id) ON DELETE CASCADE,
  resident_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  guard_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  courier_name TEXT NOT NULL,
  tracking_number TEXT DEFAULT '',
  recipient_name TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'At Gate' CHECK (status IN ('At Gate', 'Collected', 'Returned')),
  notes TEXT DEFAULT '',
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  collected_at TIMESTAMPTZ
);

-- 6. Notices & Events Table
CREATE TABLE IF NOT EXISTS public.notices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  society_id UUID NOT NULL REFERENCES public.societies(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Notice' CHECK (category IN ('Notice', 'Event', 'Maintenance', 'Emergency')),
  content TEXT NOT NULL,
  event_date TIMESTAMPTZ,
  location TEXT DEFAULT '',
  is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for new tables
CREATE INDEX IF NOT EXISTS idx_facilities_society ON public.facilities(society_id);
CREATE INDEX IF NOT EXISTS idx_facility_bookings_resident ON public.facility_bookings(resident_id, booking_date);
CREATE INDEX IF NOT EXISTS idx_parcels_flat_status ON public.parcels(flat_id, status);
CREATE INDEX IF NOT EXISTS idx_notices_society_created ON public.notices(society_id, is_pinned DESC, created_at DESC);

-- Enable RLS on new tables
ALTER TABLE public.facilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.facility_bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parcels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notices ENABLE ROW LEVEL SECURITY;

-- RLS Policies for Facilities
DROP POLICY IF EXISTS "facilities_read_society" ON public.facilities;
CREATE POLICY "facilities_read_society" ON public.facilities
  FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "facilities_admin_write" ON public.facilities;
CREATE POLICY "facilities_admin_write" ON public.facilities
  FOR ALL USING (public.current_user_role() = 'admin');

-- RLS Policies for Facility Bookings
DROP POLICY IF EXISTS "bookings_select" ON public.facility_bookings;
CREATE POLICY "bookings_select" ON public.facility_bookings
  FOR SELECT USING (resident_id = auth.uid() OR public.current_user_role() = 'admin');
DROP POLICY IF EXISTS "bookings_resident_insert" ON public.facility_bookings;
CREATE POLICY "bookings_resident_insert" ON public.facility_bookings
  FOR INSERT WITH CHECK (resident_id = auth.uid());
DROP POLICY IF EXISTS "bookings_update" ON public.facility_bookings;
CREATE POLICY "bookings_update" ON public.facility_bookings
  FOR UPDATE USING (resident_id = auth.uid() OR public.current_user_role() = 'admin');

-- RLS Policies for Parcels
DROP POLICY IF EXISTS "parcels_select" ON public.parcels;
CREATE POLICY "parcels_select" ON public.parcels
  FOR SELECT USING (
    public.current_user_role() IN ('admin', 'guard')
    OR flat_id = (SELECT flat_id FROM public.profiles WHERE id = auth.uid())
  );
DROP POLICY IF EXISTS "parcels_guard_admin_insert" ON public.parcels;
CREATE POLICY "parcels_guard_admin_insert" ON public.parcels
  FOR INSERT WITH CHECK (public.current_user_role() IN ('admin', 'guard'));
DROP POLICY IF EXISTS "parcels_update" ON public.parcels;
CREATE POLICY "parcels_update" ON public.parcels
  FOR UPDATE USING (
    public.current_user_role() IN ('admin', 'guard')
    OR flat_id = (SELECT flat_id FROM public.profiles WHERE id = auth.uid())
  );

-- RLS Policies for Notices & Events
DROP POLICY IF EXISTS "notices_read_all_auth" ON public.notices;
CREATE POLICY "notices_read_all_auth" ON public.notices
  FOR SELECT USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "notices_admin_write" ON public.notices;
CREATE POLICY "notices_admin_write" ON public.notices
  FOR ALL USING (public.current_user_role() = 'admin');

-- Storage bucket & policies (ensure society-uploads exists and allows authenticated uploads/updates)
INSERT INTO storage.buckets (id, name, public)
VALUES ('society-uploads', 'society-uploads', TRUE)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "storage_public_read" ON storage.objects;
CREATE POLICY "storage_public_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'society-uploads');

DROP POLICY IF EXISTS "storage_authenticated_upload" ON storage.objects;
CREATE POLICY "storage_authenticated_upload" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'society-uploads' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "storage_authenticated_update" ON storage.objects;
CREATE POLICY "storage_authenticated_update" ON storage.objects
  FOR UPDATE USING (bucket_id = 'society-uploads' AND auth.role() = 'authenticated');

DROP POLICY IF EXISTS "storage_authenticated_delete" ON storage.objects;
CREATE POLICY "storage_authenticated_delete" ON storage.objects
  FOR DELETE USING (bucket_id = 'society-uploads' AND auth.role() = 'authenticated');

-- Re-grant privileges on newly created tables
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

-- Seed initial society & flats only if empty
DO $$
DECLARE
  v_society_id UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.societies LIMIT 1) THEN
    INSERT INTO public.societies (name, address, city, upi_id)
    VALUES ('Emerald Heights Residency', 'Sector 14, Palm Avenue', 'Pune', 'emeraldheights@upi')
    RETURNING id INTO v_society_id;

    INSERT INTO public.flats (society_id, wing, flat_number, floor, area_sqft, occupancy_status)
    VALUES
      (v_society_id, 'A', '101', 1, 1250, 'Vacant'),
      (v_society_id, 'A', '102', 1, 1250, 'Vacant'),
      (v_society_id, 'A', '201', 2, 1400, 'Vacant'),
      (v_society_id, 'A', '202', 2, 1400, 'Vacant'),
      (v_society_id, 'B', '101', 1, 1250, 'Vacant'),
      (v_society_id, 'B', '102', 1, 1250, 'Vacant'),
      (v_society_id, 'B', '201', 2, 1550, 'Vacant'),
      (v_society_id, 'B', '202', 2, 1550, 'Vacant');
  END IF;
END $$;
