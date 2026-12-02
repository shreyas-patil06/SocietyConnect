# SocietyConnect — Smart Housing Society Management System

A full-stack housing society management platform built with **HTML5, CSS3, Vanilla JavaScript (ES6), Node.js, Express.js, and Supabase (PostgreSQL, Authentication, Storage)**.

## Key Features by Role

- **Resident**
  - Personal Gate QR Code (unique cryptographic token with regeneration)
  - Guest Pass QR Generator (`Single-Use` or `Multi-Entry` with expiration)
  - Walk-In Visitor Approval Requests (Approve / Reject gate requests)
  - Visitor Check-In / Check-Out History & Notifications
  - Photo-backed Maintenance Complaints & Status Tracking
  - Maintenance Bills, Society UPI Payment QR, and Payment Receipt Upload
  - Facilities Booking, Parcel Tracking, Notices & Events, and Emergency SOS
- **Security Guard**
  - Live Camera & Uploaded Image QR Scanner (`jsQR`) + Manual Token Verification
  - Prevents reuse of expired, revoked, or already-used passes and duplicate check-ins/check-outs
  - Walk-In Visitor Verification: Sends Resident Approval Request + generates 6-digit OTP (10-min expiry, 3-attempt limit); entry is unlocked only after both Resident Approval and OTP Verification
  - Expected Visitors, Currently Inside Queue, Gate Parcel Intake, and Audit History
  - Real-Time Emergency Alert Response (Acknowledge, Dispatch, Resolve)
- **Maintenance Staff**
  - Assigned Complaints Dashboard
  - Ticket Details with Resident Photo Evidence
  - Accept Tickets, Log Progress Notes, and Mark Resolved
- **Admin**
  - Society Executive Dashboard (KPIs, Visitor Traffic Chart, Complaint Resolution Gauge)
  - Manage Flats, Residents, Security Guards, and Maintenance Staff
  - Assign Complaints & Update Priorities
  - Configure Society UPI Payment QR, Issue Single/Bulk Maintenance Bills, and Verify/Reject Resident Payment Receipts
  - Manage Facilities, Bookings, Parcels, Notices, Emergency Alerts, and CSV Reports

---

## Supabase Database & Storage Setup

1. Create a project in [Supabase](https://supabase.com/).
2. Open the **SQL Editor** in your Supabase dashboard and run `database/schema.sql` (and `database/migration_supabase_fix.sql` if upgrading an existing database).
3. Copy `.env.example` to `.env` (or `.env.local`) and fill in:
   - `SUPABASE_URL` (or `SUPABASE_PROJECT_ID`)
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (server-side only; never expose in frontend JS)
   - `SUPABASE_STORAGE_BUCKET=society-uploads`

---

## Running Locally

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`.
For development with Node/Express directly, you can also run `npm run dev`.

