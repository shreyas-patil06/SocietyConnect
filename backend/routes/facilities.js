import express from 'express';
import {
  deleteRows,
  insertRow,
  selectOne,
  selectRows,
  updateRows,
} from '../config/db.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { saveUploadedFile, uploadMiddleware } from '../services/storageService.js';
import { createNotification, notifyRole } from '../services/notificationService.js';

const router = express.Router();

const VALID_FACILITY_STATUSES = ['Available', 'Maintenance', 'Closed'];
const VALID_BOOKING_STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancelled'];

// List society facilities
router.get('/', requireAuth, async (req, res) => {
  try {
    const sb = req.supabase;
    const filters = req.user.society_id ? { society_id: req.user.society_id } : {};
    const facilities = await selectRows('facilities', { filters, orderBy: 'name', ascending: true }, sb);
    res.json({ facilities });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin creates a facility
router.post('/', requireAuth, requireRole('admin'), uploadMiddleware.single('image'), async (req, res) => {
  try {
    const sb = req.supabase;
    const {
      name,
      description = '',
      location = '',
      capacity = 20,
      booking_fee = 0,
      open_hours = '06:00 AM - 10:00 PM',
      status = 'Available',
    } = req.body || {};

    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Facility name is required' });
    }

    const societyId = req.user.society_id || (await selectRows('societies', { limit: 1 }, sb))[0]?.id;
    if (!societyId) return res.status(400).json({ error: 'Society ID not found' });

    let imageUrl = '';
    if (req.file) {
      imageUrl = await saveUploadedFile(req.file, 'facilities', sb);
    }

    const now = new Date().toISOString();
    const facility = await insertRow(
      'facilities',
      {
        society_id: societyId,
        name: cleanName,
        description: String(description || '').trim(),
        location: String(location || '').trim(),
        capacity: Math.max(1, Number(capacity) || 20),
        booking_fee: Math.max(0, Number(booking_fee) || 0),
        open_hours: String(open_hours || '06:00 AM - 10:00 PM').trim(),
        status: VALID_FACILITY_STATUSES.includes(status) ? status : 'Available',
        image_url: imageUrl,
        created_at: now,
        updated_at: now,
      },
      sb
    );

    res.status(201).json({ facility });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin updates facility
router.patch('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const facility = await selectOne('facilities', { id: req.params.id }, sb);
    if (!facility) return res.status(404).json({ error: 'Facility not found' });

    const { name, description, location, capacity, booking_fee, open_hours, status } = req.body || {};
    const updates = { updated_at: new Date().toISOString() };
    if (name && String(name).trim().length >= 2) updates.name = String(name).trim();
    if (description !== undefined) updates.description = String(description).trim();
    if (location !== undefined) updates.location = String(location).trim();
    if (capacity !== undefined) updates.capacity = Math.max(1, Number(capacity) || facility.capacity);
    if (booking_fee !== undefined) updates.booking_fee = Math.max(0, Number(booking_fee) || 0);
    if (open_hours !== undefined) updates.open_hours = String(open_hours).trim();
    if (status && VALID_FACILITY_STATUSES.includes(status)) updates.status = status;

    const updated = await updateRows('facilities', { id: facility.id }, updates, sb);
    res.json({ facility: updated[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin deletes facility
router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const facility = await selectOne('facilities', { id: req.params.id }, sb);
    if (!facility) return res.status(404).json({ error: 'Facility not found' });
    await deleteRows('facilities', { id: facility.id }, sb);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List facility bookings (Resident: own; Admin: all society)
router.get('/bookings', requireAuth, async (req, res) => {
  try {
    const sb = req.supabase;
    let bookings = [];
    if (req.user.role === 'resident') {
      bookings = await selectRows(
        'facility_bookings',
        {
          filters: { resident_id: req.user.id },
          orderBy: 'booking_date',
          ascending: false,
        },
        sb
      );
    } else if (req.user.role === 'admin') {
      bookings = await selectRows(
        'facility_bookings',
        {
          filters: req.user.society_id ? { society_id: req.user.society_id } : {},
          orderBy: 'created_at',
          ascending: false,
        },
        sb
      );
    } else {
      return res.status(403).json({ error: 'Access denied' });
    }

    const [facilities, flats, profiles] = await Promise.all([
      selectRows('facilities', {}, sb),
      selectRows('flats', {}, sb),
      selectRows('profiles', {}, sb),
    ]);

    const facMap = new Map(facilities.map((f) => [f.id, f]));
    const flatMap = new Map(flats.map((f) => [f.id, f]));
    const profMap = new Map(profiles.map((p) => [p.id, p]));

    const enriched = bookings.map((b) => {
      const fac = facMap.get(b.facility_id);
      const flat = flatMap.get(b.flat_id);
      const resUser = profMap.get(b.resident_id);
      return {
        ...b,
        facility_name: fac?.name || 'Facility',
        facility_location: fac?.location || '',
        booking_fee: Number(fac?.booking_fee || 0),
        flat_label: flat ? `${flat.wing}-${flat.flat_number}` : '',
        resident_name: resUser?.full_name || '',
        resident_phone: resUser?.phone || '',
      };
    });

    res.json({ bookings: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Resident submits a facility booking request
router.post('/bookings', requireAuth, requireRole('resident', 'admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const { facility_id, booking_date, time_slot, purpose = 'Resident Event', flat_id: bodyFlatId } = req.body || {};

    if (!facility_id) return res.status(400).json({ error: 'Please select a facility' });
    if (!booking_date) return res.status(400).json({ error: 'Booking date is required' });
    if (!time_slot || !String(time_slot).trim()) return res.status(400).json({ error: 'Time slot is required' });

    const targetFlatId = req.user.role === 'admin' && bodyFlatId ? bodyFlatId : req.user.flat_id;
    if (!targetFlatId) return res.status(400).json({ error: 'Flat information is required to book a facility' });

    const [facility, flat] = await Promise.all([
      selectOne('facilities', { id: facility_id }, sb),
      selectOne('flats', { id: targetFlatId }, sb),
    ]);
    if (!facility) return res.status(404).json({ error: 'Facility not found' });
    if (!flat) return res.status(404).json({ error: 'Flat not found' });
    if (facility.status !== 'Available') {
      return res.status(400).json({ error: `Facility is currently ${facility.status} and cannot be booked` });
    }

    const existingSameSlot = await selectRows(
      'facility_bookings',
      {
        filters: {
          facility_id: facility.id,
          booking_date,
          time_slot: String(time_slot).trim(),
          status: 'Approved',
        },
      },
      sb
    );
    if (existingSameSlot.length > 0) {
      return res.status(409).json({ error: 'This facility and time slot is already booked and approved' });
    }

    const now = new Date().toISOString();
    const booking = await insertRow(
      'facility_bookings',
      {
        society_id: facility.society_id,
        facility_id: facility.id,
        flat_id: flat.id,
        resident_id: req.user.id,
        booking_date,
        time_slot: String(time_slot).trim(),
        purpose: String(purpose || 'Resident Event').trim(),
        status: 'Pending',
        admin_remarks: '',
        created_at: now,
        updated_at: now,
      },
      sb
    );

    await notifyRole(
      {
        societyId: facility.society_id,
        role: 'admin',
        title: 'New Facility Booking Request',
        message: `${req.user.full_name} (Flat ${flat.wing}-${flat.flat_number}) requested ${facility.name} on ${booking_date} (${booking.time_slot}).`,
        type: 'info',
        referenceId: booking.id,
      },
      sb
    );

    res.status(201).json({ booking });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Update booking status (Admin: Approve/Reject; Resident: Cancel own)
router.patch('/bookings/:id/status', requireAuth, requireRole('resident', 'admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const booking = await selectOne('facility_bookings', { id: req.params.id }, sb);
    if (!booking) return res.status(404).json({ error: 'Booking not found' });

    const { status, admin_remarks = '' } = req.body || {};
    if (!VALID_BOOKING_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid booking status' });
    }

    if (req.user.role === 'resident') {
      if (booking.resident_id !== req.user.id) {
        return res.status(403).json({ error: 'You can only manage your own bookings' });
      }
      if (status !== 'Cancelled') {
        return res.status(403).json({ error: 'Residents can only cancel bookings' });
      }
    }

    const updated = await updateRows(
      'facility_bookings',
      { id: booking.id },
      {
        status,
        admin_remarks:
          req.user.role === 'admin' ? String(admin_remarks || '').trim() : booking.admin_remarks,
        updated_at: new Date().toISOString(),
      },
      sb
    );

    const facility = await selectOne('facilities', { id: booking.facility_id }, sb);
    if (req.user.role === 'admin') {
      await createNotification(
        {
          userId: booking.resident_id,
          societyId: booking.society_id,
          title: `Facility Booking ${status}`,
          message: `Your booking for ${facility?.name || 'Facility'} on ${booking.booking_date} (${booking.time_slot}) was ${status.toLowerCase()}.`,
          type: 'info',
          referenceId: booking.id,
        },
        sb
      );
    }

    res.json({ booking: updated[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
