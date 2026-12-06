import express from 'express';
import {
  insertRow,
  selectOne,
  selectRows,
  updateRows,
} from '../config/db.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { saveUploadedFile, uploadMiddleware } from '../services/storageService.js';
import { createNotification, notifyRole } from '../services/notificationService.js';
import {
  cacheAssignedComplaints,
  enrichComplaintsList,
  getCachedComplaint,
  getSingleStaffComplaint,
  getStaffAssignedComplaints,
  mapStaffStatusToComplaintStatus,
  syncAdminComplaintAssignments,
  updateCachedComplaintOnStaffStatus,
} from '../services/complaintAssignmentService.js';

const router = express.Router();

const VALID_CATEGORIES = ['Plumbing', 'Electrical', 'Security', 'Cleaning', 'Lift', 'Parking', 'Other'];
const VALID_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const VALID_STATUSES = ['Pending', 'Assigned', 'In Progress', 'Resolved', 'Rejected'];

async function enrichComplaints(complaints, client) {
  return enrichComplaintsList(complaints, client);
}

function overlayCachedProgressForResident(enriched) {
  return enriched.map((c) => {
    const cached = getCachedComplaint(c.id);
    if (!cached) return c;
    const cachedTs = Date.parse(cached.updated_at || 0) || 0;
    const dbTs = Date.parse(c.updated_at || c.created_at || 0) || 0;
    if (cachedTs > dbTs && c.status !== 'Rejected') {
      return {
        ...c,
        status: cached.status || c.status,
        staff_status: cached.staff_status || c.staff_status,
        progress_notes: cached.progress_notes ?? c.progress_notes,
        resolution_notes: cached.resolution_notes ?? c.resolution_notes,
        assigned_staff_id: cached.assigned_staff_id || c.assigned_staff_id,
        assigned_staff_name: cached.assigned_staff_name || c.assigned_staff_name,
        assigned_at: cached.assigned_at || c.assigned_at,
        updated_at: cached.updated_at,
      };
    }
    return {
      ...c,
      assigned_staff_id: c.assigned_staff_id || cached.assigned_staff_id || null,
      assigned_staff_name: c.assigned_staff_name || cached.assigned_staff_name || '',
      staff_status: c.staff_status || cached.staff_status || '',
      progress_notes: c.progress_notes || cached.progress_notes || '',
      assigned_at: c.assigned_at || cached.assigned_at || null,
    };
  });
}

// List complaints by role
router.get('/', requireAuth, async (req, res) => {
  try {
    const sb = req.supabase;
    if (req.user.role === 'resident') {
      const complaints = await selectRows(
        'complaints',
        {
          filters: { resident_id: req.user.id },
          orderBy: 'created_at',
          ascending: false,
        },
        sb
      );
      const enriched = overlayCachedProgressForResident(await enrichComplaints(complaints, sb));
      return res.json({ complaints: enriched });
    }

    if (req.user.role === 'staff') {
      const enriched = await getStaffAssignedComplaints(req.user, sb);
      return res.json({ complaints: enriched });
    }

    if (req.user.role === 'admin') {
      const complaints = await selectRows(
        'complaints',
        {
          filters: req.user.society_id ? { society_id: req.user.society_id } : {},
          orderBy: 'created_at',
          ascending: false,
        },
        sb
      );
      const enriched = await syncAdminComplaintAssignments(complaints, sb);
      return res.json({ complaints: enriched });
    }

    return res.status(403).json({ error: 'Access denied' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Single complaint details
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const sb = req.supabase;
    if (req.user.role === 'staff') {
      const result = await getSingleStaffComplaint(req.params.id, req.user, sb);
      if (result.errorStatus) {
        return res.status(result.errorStatus).json({ error: result.errorMessage });
      }
      return res.json({ complaint: result.complaint });
    }

    if (!['resident', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const complaint = await selectOne('complaints', { id: req.params.id }, sb);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    if (req.user.role === 'resident' && complaint.resident_id !== req.user.id) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const [enriched] = await enrichComplaints([complaint], sb);
    if (req.user.role === 'admin') {
      cacheAssignedComplaints([enriched]);
    }
    const finalComplaint =
      req.user.role === 'resident' ? overlayCachedProgressForResident([enriched])[0] : enriched;
    res.json({ complaint: finalComplaint });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Submit complaint (Resident)
router.post('/', requireAuth, requireRole('resident', 'admin'), uploadMiddleware.single('image'), async (req, res) => {
  try {
    const sb = req.supabase;
    const { title, category, description, priority = 'Medium', flat_id: bodyFlatId } = req.body || {};
    const cleanTitle = String(title || '').trim();
    const cleanDesc = String(description || '').trim();
    const targetFlatId = req.user.role === 'admin' && bodyFlatId ? bodyFlatId : req.user.flat_id;

    if (!cleanTitle || cleanTitle.length < 3) {
      return res.status(400).json({ error: 'Complaint title must be at least 3 characters' });
    }
    if (!VALID_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Invalid complaint category' });
    }
    if (!cleanDesc || cleanDesc.length < 5) {
      return res.status(400).json({ error: 'Please provide a clear description' });
    }
    if (!targetFlatId) {
      return res.status(400).json({ error: 'Resident flat is required' });
    }

    const flat = await selectOne('flats', { id: targetFlatId }, sb);
    if (!flat) return res.status(404).json({ error: 'Flat not found' });

    let imageUrl = '';
    if (req.file) {
      imageUrl = await saveUploadedFile(req.file, 'complaints', sb);
    }

    const now = new Date().toISOString();
    const complaint = await insertRow(
      'complaints',
      {
        society_id: flat.society_id,
        flat_id: flat.id,
        resident_id: req.user.id,
        title: cleanTitle,
        category,
        description: cleanDesc,
        image_url: imageUrl,
        priority: VALID_PRIORITIES.includes(priority) ? priority : 'Medium',
        status: 'Pending',
        resolution_notes: '',
        created_at: now,
        updated_at: now,
      },
      sb
    );

    await notifyRole(
      {
        societyId: flat.society_id,
        role: 'admin',
        title: 'New Resident Complaint',
        message: `Flat ${flat.wing}-${flat.flat_number} submitted "${cleanTitle}" (${category}).`,
        type: 'complaint',
        referenceId: complaint.id,
      },
      sb
    );

    const [enriched] = await enrichComplaints([complaint], sb);
    res.status(201).json({ complaint: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin assigns complaint to maintenance staff & updates priority
router.patch('/:id/assign', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const complaint = await selectOne('complaints', { id: req.params.id }, sb);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    const { staff_id, priority, progress_notes = '' } = req.body || {};
    if (!staff_id) return res.status(400).json({ error: 'Maintenance staff member is required' });

    const staff = await selectOne('profiles', { id: staff_id, role: 'staff', is_active: true }, sb);
    if (!staff) return res.status(404).json({ error: 'Active maintenance staff member not found' });

    const now = new Date().toISOString();
    const existingAssignment = await selectOne('complaint_assignments', { complaint_id: complaint.id }, sb);

    if (existingAssignment) {
      await updateRows(
        'complaint_assignments',
        { id: existingAssignment.id },
        {
          staff_id: staff.id,
          assigned_by: req.user.id,
          staff_status: 'Assigned',
          progress_notes: String(progress_notes || existingAssignment.progress_notes || '').trim(),
          assigned_at: now,
          updated_at: now,
        },
        sb
      );
    } else {
      await insertRow(
        'complaint_assignments',
        {
          complaint_id: complaint.id,
          staff_id: staff.id,
          assigned_by: req.user.id,
          staff_status: 'Assigned',
          progress_notes: String(progress_notes || '').trim(),
          assigned_at: now,
          updated_at: now,
        },
        sb
      );
    }

    await updateRows(
      'complaints',
      { id: complaint.id },
      {
        priority: VALID_PRIORITIES.includes(priority) ? priority : complaint.priority,
        status: 'Assigned',
        updated_at: now,
      },
      sb
    );

    await createNotification(
      {
        userId: staff.id,
        societyId: complaint.society_id,
        title: 'New Complaint Assigned',
        message: `You were assigned "${complaint.title}" (${complaint.category}).`,
        type: 'complaint',
        referenceId: complaint.id,
      },
      sb
    );

    await createNotification(
      {
        userId: complaint.resident_id,
        societyId: complaint.society_id,
        title: 'Complaint Assigned to Staff',
        message: `Your complaint "${complaint.title}" has been assigned to ${staff.full_name}.`,
        type: 'complaint',
        referenceId: complaint.id,
      },
      sb
    );

    const updated = await selectOne('complaints', { id: complaint.id }, sb);
    const [enriched] = await enrichComplaints([updated || complaint], sb);
    cacheAssignedComplaints([enriched]);
    res.json({ complaint: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Staff or Admin updates complaint progress / status
router.patch('/:id/status', requireAuth, requireRole('staff', 'admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const { status, priority, progress_notes, resolution_notes } = req.body || {};
    const now = new Date().toISOString();

    if (req.user.role === 'staff') {
      const assignment = await selectOne(
        'complaint_assignments',
        {
          complaint_id: req.params.id,
          staff_id: req.user.id,
        },
        sb
      );
      if (!assignment) {
        const anyComplaint = await selectOne('complaints', { id: req.params.id }, sb).catch(() => null);
        if (!anyComplaint) {
          return res.status(404).json({ error: 'Complaint not found' });
        }
        return res.status(403).json({ error: 'You are not assigned to this complaint' });
      }
      if (!['Accepted', 'In Progress', 'Resolved'].includes(status)) {
        return res.status(400).json({ error: 'Staff can set status to Accepted, In Progress, or Resolved' });
      }

      const mappedComplaintStatus = mapStaffStatusToComplaintStatus(status, 'In Progress');
      const nextNotes =
        progress_notes !== undefined ? String(progress_notes).trim() : assignment.progress_notes;

      await updateRows(
        'complaint_assignments',
        { id: assignment.id },
        {
          staff_status: status,
          progress_notes: nextNotes,
          updated_at: now,
        },
        sb
      );

      const dbComplaint = await selectOne('complaints', { id: req.params.id }, sb).catch(() => null);
      const cached = getCachedComplaint(req.params.id);
      const nextResolutionNotes =
        resolution_notes !== undefined
          ? String(resolution_notes).trim()
          : progress_notes !== undefined
          ? String(progress_notes).trim()
          : dbComplaint?.resolution_notes ?? cached?.resolution_notes ?? '';

      const updatedDbRows = await updateRows(
        'complaints',
        { id: req.params.id },
        {
          status: mappedComplaintStatus,
          resolution_notes: nextResolutionNotes,
          updated_at: now,
        },
        sb
      ).catch(() => []);

      if (!updatedDbRows.length) {
        updateCachedComplaintOnStaffStatus(req.params.id, {
          status: mappedComplaintStatus,
          staff_status: status,
          progress_notes: nextNotes,
          resolution_notes: nextResolutionNotes,
          updated_at: now,
        });
      }

      const residentId = dbComplaint?.resident_id || cached?.resident_id || null;
      const societyId = dbComplaint?.society_id || cached?.society_id || req.user.society_id || null;
      const complaintTitle = dbComplaint?.title || cached?.title || 'Maintenance Ticket';

      if (residentId) {
        await createNotification(
          {
            userId: residentId,
            societyId,
            title: `Complaint ${mappedComplaintStatus}`,
            message: `${req.user.full_name} updated "${complaintTitle}" to ${mappedComplaintStatus}.`,
            type: 'complaint',
            referenceId: req.params.id,
          },
          sb
        );
      }

      if (mappedComplaintStatus === 'Resolved') {
        await notifyRole(
          {
            societyId,
            role: 'admin',
            title: 'Complaint Resolved by Staff',
            message: `"${complaintTitle}" was marked Resolved by ${req.user.full_name}.`,
            type: 'complaint',
            referenceId: req.params.id,
          },
          sb
        );
      }

      const result = await getSingleStaffComplaint(req.params.id, req.user, sb);
      return res.json({ complaint: result.complaint });
    }

    const complaint = await selectOne('complaints', { id: req.params.id }, sb);
    if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

    const updates = { updated_at: now };
    if (status && VALID_STATUSES.includes(status)) updates.status = status;
    if (priority && VALID_PRIORITIES.includes(priority)) updates.priority = priority;
    if (resolution_notes !== undefined) updates.resolution_notes = String(resolution_notes).trim();

    await updateRows('complaints', { id: complaint.id }, updates, sb);

    if (updates.status) {
      await createNotification(
        {
          userId: complaint.resident_id,
          societyId: complaint.society_id,
          title: `Complaint ${updates.status}`,
          message: `Admin updated your complaint "${complaint.title}" to ${updates.status}.`,
          type: 'complaint',
          referenceId: complaint.id,
        },
        sb
      );
    }

    const updated = await selectOne('complaints', { id: complaint.id }, sb);
    const [enriched] = await enrichComplaints([updated || complaint], sb);
    cacheAssignedComplaints([enriched]);
    res.json({ complaint: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
