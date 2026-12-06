import express from 'express';
import {
  insertRow,
  selectOne,
  selectRows,
  updateRows,
} from '../config/db.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createNotification } from '../services/notificationService.js';

const router = express.Router();

const VALID_PARCEL_STATUSES = ['At Gate', 'Collected', 'Returned'];

// List parcels (Resident: own flat; Guard/Admin: society-wide)
router.get('/', requireAuth, async (req, res) => {
  try {
    const sb = req.supabase;
    let parcels = [];
    if (req.user.role === 'resident') {
      if (!req.user.flat_id) return res.json({ parcels: [] });
      parcels = await selectRows(
        'parcels',
        {
          filters: { flat_id: req.user.flat_id },
          orderBy: 'received_at',
          ascending: false,
        },
        sb
      );
    } else if (['guard', 'admin'].includes(req.user.role)) {
      parcels = await selectRows(
        'parcels',
        {
          filters: req.user.society_id ? { society_id: req.user.society_id } : {},
          orderBy: 'received_at',
          ascending: false,
        },
        sb
      );
    } else {
      return res.status(403).json({ error: 'Access denied' });
    }

    const [flats, profiles] = await Promise.all([
      selectRows('flats', {}, sb),
      selectRows('profiles', {}, sb),
    ]);
    const flatMap = new Map(flats.map((f) => [f.id, f]));
    const profMap = new Map(profiles.map((p) => [p.id, p]));

    const enriched = parcels.map((p) => {
      const flat = flatMap.get(p.flat_id);
      const guard = profMap.get(p.guard_id);
      const resident = p.resident_id ? profMap.get(p.resident_id) : null;
      return {
        ...p,
        flat_label: flat ? `${flat.wing}-${flat.flat_number}` : '',
        guard_name: guard?.full_name || '',
        resident_name: resident?.full_name || '',
      };
    });

    res.json({ parcels: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Guard or Admin logs an incoming parcel at the gate
router.post('/', requireAuth, requireRole('guard', 'admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const {
      flat_id,
      courier_name,
      tracking_number = '',
      recipient_name,
      description = '',
      notes = '',
    } = req.body || {};

    if (!flat_id) return res.status(400).json({ error: 'Target flat is required' });
    const cleanCourier = String(courier_name || '').trim();
    const cleanRecipient = String(recipient_name || '').trim();
    if (!cleanCourier) return res.status(400).json({ error: 'Courier / Delivery partner name is required' });
    if (!cleanRecipient) return res.status(400).json({ error: 'Recipient name is required' });

    const flat = await selectOne('flats', { id: flat_id }, sb);
    if (!flat) return res.status(404).json({ error: 'Flat not found' });

    const flatResidents = await selectRows(
      'profiles',
      { filters: { flat_id: flat.id, role: 'resident', is_active: true } },
      sb
    );
    const primaryResidentId = flatResidents[0]?.id || null;

    const now = new Date().toISOString();
    const parcel = await insertRow(
      'parcels',
      {
        society_id: flat.society_id,
        flat_id: flat.id,
        resident_id: primaryResidentId,
        guard_id: req.user.id,
        courier_name: cleanCourier,
        tracking_number: String(tracking_number || '').trim(),
        recipient_name: cleanRecipient,
        description: String(description || '').trim(),
        status: 'At Gate',
        notes: String(notes || '').trim(),
        received_at: now,
      },
      sb
    );

    for (const r of flatResidents) {
      await createNotification(
        {
          userId: r.id,
          societyId: flat.society_id,
          title: 'Parcel Arrived at Gate',
          message: `A ${cleanCourier} parcel for ${cleanRecipient} (Flat ${flat.wing}-${flat.flat_number}) is waiting at the main gate.`,
          type: 'info',
          referenceId: parcel.id,
        },
        sb
      );
    }

    res.status(201).json({
      parcel: {
        ...parcel,
        flat_label: `${flat.wing}-${flat.flat_number}`,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mark parcel Collected or Returned
router.patch('/:id/status', requireAuth, requireRole('guard', 'admin', 'resident'), async (req, res) => {
  try {
    const sb = req.supabase;
    const parcel = await selectOne('parcels', { id: req.params.id }, sb);
    if (!parcel) return res.status(404).json({ error: 'Parcel not found' });

    const { status, notes } = req.body || {};
    if (!VALID_PARCEL_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid parcel status' });
    }

    if (req.user.role === 'resident') {
      if (parcel.flat_id !== req.user.flat_id) {
        return res.status(403).json({ error: 'You can only confirm collection for your own flat' });
      }
      if (status !== 'Collected') {
        return res.status(403).json({ error: 'Residents can only mark parcels as Collected' });
      }
    }

    const updates = { status };
    if (notes !== undefined) updates.notes = String(notes).trim();
    if (status === 'Collected') {
      updates.collected_at = new Date().toISOString();
    }

    const updated = await updateRows('parcels', { id: parcel.id }, updates, sb);

    if (parcel.resident_id && req.user.role !== 'resident') {
      await createNotification(
        {
          userId: parcel.resident_id,
          societyId: parcel.society_id,
          title: `Parcel Marked ${status}`,
          message: `Your ${parcel.courier_name} parcel for ${parcel.recipient_name} has been marked as ${status}.`,
          type: 'info',
          referenceId: parcel.id,
        },
        sb
      );
    }

    res.json({ parcel: updated[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
