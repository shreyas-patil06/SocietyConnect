import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { selectOne, selectRows, updateRows } from '../config/db.js';

const CACHE_FILE = path.join(os.tmpdir(), 'societyconnect-assigned-complaints.json');

const assignedComplaintStore = new Map();

function loadStoreFromDisk() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return;
    const raw = fs.readFileSync(CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      for (const [id, value] of Object.entries(parsed)) {
        if (id && value && typeof value === 'object') {
          assignedComplaintStore.set(id, value);
        }
      }
    }
  } catch {
    // Ignore unreadable cache file
  }
}

function persistStoreToDisk() {
  try {
    const obj = Object.fromEntries(assignedComplaintStore.entries());
    fs.writeFileSync(CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // Non-fatal in read-only or restricted temp environments
  }
}

loadStoreFromDisk();

export function mapStaffStatusToComplaintStatus(staffStatus, fallbackStatus = 'Assigned') {
  if (staffStatus === 'Accepted' || staffStatus === 'In Progress') return 'In Progress';
  if (staffStatus === 'Resolved') return 'Resolved';
  if (staffStatus === 'Assigned') return 'Assigned';
  return fallbackStatus;
}

export function cacheAssignedComplaints(enrichedComplaints = []) {
  let changed = false;
  for (const item of enrichedComplaints) {
    if (!item || !item.id) continue;
    if (!item.assigned_staff_id && !item.assignment) continue;
    const existing = assignedComplaintStore.get(item.id) || {};
    assignedComplaintStore.set(item.id, {
      ...existing,
      id: item.id,
      society_id: item.society_id ?? existing.society_id ?? null,
      flat_id: item.flat_id ?? existing.flat_id ?? null,
      resident_id: item.resident_id ?? existing.resident_id ?? null,
      title: item.title || existing.title || 'Maintenance Ticket',
      category: item.category || existing.category || 'Other',
      description: item.description ?? existing.description ?? '',
      image_url: item.image_url ?? existing.image_url ?? '',
      priority: item.priority || existing.priority || 'Medium',
      status: item.status || existing.status || 'Assigned',
      resolution_notes: item.resolution_notes ?? existing.resolution_notes ?? '',
      created_at: item.created_at || existing.created_at || item.updated_at || new Date().toISOString(),
      updated_at: item.updated_at || existing.updated_at || new Date().toISOString(),
      flat_label: item.flat_label || existing.flat_label || '',
      resident_name: item.resident_name || existing.resident_name || '',
      resident_phone: item.resident_phone || existing.resident_phone || '',
      assigned_staff_id: item.assigned_staff_id || item.assignment?.staff_id || existing.assigned_staff_id || null,
      assigned_staff_name: item.assigned_staff_name || existing.assigned_staff_name || '',
      assigned_by: item.assigned_by || item.assignment?.assigned_by || existing.assigned_by || null,
      assigned_by_name: item.assigned_by_name || existing.assigned_by_name || '',
      assigned_at: item.assigned_at || item.assignment?.assigned_at || existing.assigned_at || null,
      staff_status: item.staff_status || item.assignment?.staff_status || existing.staff_status || 'Assigned',
      progress_notes: item.progress_notes ?? item.assignment?.progress_notes ?? existing.progress_notes ?? '',
    });
    changed = true;
  }
  if (changed) persistStoreToDisk();
}

export function getCachedComplaint(complaintId) {
  if (!complaintId) return null;
  return assignedComplaintStore.get(complaintId) || null;
}

export function updateCachedComplaintOnStaffStatus(complaintId, updates = {}) {
  const existing = assignedComplaintStore.get(complaintId);
  if (!existing) return null;
  const next = {
    ...existing,
    ...updates,
  };
  assignedComplaintStore.set(complaintId, next);
  persistStoreToDisk();
  return next;
}

export async function enrichComplaintsList(complaints, client) {
  if (!Array.isArray(complaints) || complaints.length === 0) return [];

  const [flats, profiles, assignments] = await Promise.all([
    selectRows('flats', {}, client).catch(() => []),
    selectRows('profiles', {}, client).catch(() => []),
    selectRows('complaint_assignments', { orderBy: 'assigned_at', ascending: false }, client).catch(() => []),
  ]);

  const flatMap = new Map(flats.map((f) => [f.id, f]));
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  const assignmentByComplaint = new Map();
  for (const a of assignments) {
    if (!assignmentByComplaint.has(a.complaint_id)) {
      assignmentByComplaint.set(a.complaint_id, a);
    }
  }

  return complaints.map((c) => {
    const flat = flatMap.get(c.flat_id);
    const resident = profileMap.get(c.resident_id);
    const assignment = assignmentByComplaint.get(c.id) || null;
    const staff = assignment ? profileMap.get(assignment.staff_id) : null;
    const assigner = assignment?.assigned_by ? profileMap.get(assignment.assigned_by) : null;
    return {
      ...c,
      flat_label: flat ? `${flat.wing}-${flat.flat_number}` : '',
      resident_name: resident?.full_name || '',
      resident_phone: resident?.phone || '',
      assignment,
      assigned_staff_id: assignment?.staff_id || null,
      assigned_staff_name: staff?.full_name || '',
      assigned_by: assignment?.assigned_by || null,
      assigned_by_name: assigner?.full_name || '',
      assigned_at: assignment?.assigned_at || null,
      staff_status: assignment?.staff_status || '',
      progress_notes: assignment?.progress_notes || '',
    };
  });
}

function parseAssignmentNotification(notif) {
  if (!notif?.message) return {};
  const match = String(notif.message).match(/assigned\s+"([^"]+)"\s+\(([^)]+)\)/i);
  if (!match) return {};
  return {
    title: match[1] || '',
    category: match[2] || '',
  };
}

function mergeAssignmentWithComplaint(baseComplaint, assignment, user, profileMap, notifMap) {
  const cached = getCachedComplaint(assignment.complaint_id);
  const notif = notifMap.get(assignment.complaint_id) || null;
  const parsedNotif = parseAssignmentNotification(notif);
  const assigner = assignment.assigned_by ? profileMap.get(assignment.assigned_by) : null;

  const source = baseComplaint || cached || {};
  const assignmentTs = Date.parse(assignment.updated_at || assignment.assigned_at || 0) || 0;
  const complaintTs = Date.parse(source.updated_at || source.created_at || 0) || 0;

  let effectiveStatus = source.status || mapStaffStatusToComplaintStatus(assignment.staff_status);
  if (assignmentTs >= complaintTs && assignment.staff_status) {
    effectiveStatus = mapStaffStatusToComplaintStatus(assignment.staff_status, effectiveStatus);
  } else if (!baseComplaint && assignment.staff_status) {
    effectiveStatus = mapStaffStatusToComplaintStatus(assignment.staff_status, effectiveStatus);
  }

  return {
    id: assignment.complaint_id,
    society_id: source.society_id || user.society_id || null,
    flat_id: source.flat_id || null,
    resident_id: source.resident_id || null,
    title: source.title || parsedNotif.title || 'Assigned Maintenance Ticket',
    category: source.category || parsedNotif.category || 'Maintenance',
    description:
      source.description ||
      assignment.progress_notes ||
      notif?.message ||
      'Assigned maintenance task.',
    image_url: source.image_url || '',
    priority: source.priority || 'Medium',
    status: effectiveStatus,
    resolution_notes: source.resolution_notes || assignment.progress_notes || '',
    created_at: source.created_at || assignment.assigned_at || assignment.updated_at,
    updated_at:
      assignmentTs > complaintTs
        ? assignment.updated_at || assignment.assigned_at
        : source.updated_at || assignment.updated_at || assignment.assigned_at,
    flat_label: source.flat_label || 'Society Unit',
    resident_name: source.resident_name || 'Resident',
    resident_phone: source.resident_phone || '',
    assignment,
    assigned_staff_id: assignment.staff_id,
    assigned_staff_name: user.full_name || source.assigned_staff_name || '',
    assigned_by: assignment.assigned_by || source.assigned_by || null,
    assigned_by_name: assigner?.full_name || source.assigned_by_name || '',
    assigned_at: assignment.assigned_at || source.assigned_at || null,
    staff_status: assignment.staff_status || 'Assigned',
    progress_notes: assignment.progress_notes ?? source.progress_notes ?? '',
  };
}

export async function getStaffAssignedComplaints(user, sb) {
  const assignments = await selectRows(
    'complaint_assignments',
    {
      filters: { staff_id: user.id },
      orderBy: 'updated_at',
      ascending: false,
    },
    sb
  );

  if (assignments.length === 0) return [];

  const assignmentByComplaintId = new Map();
  for (const a of assignments) {
    if (!assignmentByComplaintId.has(a.complaint_id)) {
      assignmentByComplaintId.set(a.complaint_id, a);
    }
  }
  const ids = [...assignmentByComplaintId.keys()];

  const dbComplaints = await selectRows(
    'complaints',
    {
      filters: { id: ids },
      orderBy: 'updated_at',
      ascending: false,
    },
    sb
  ).catch(() => []);

  const enrichedDb = await enrichComplaintsList(dbComplaints, sb);
  if (enrichedDb.length > 0) {
    cacheAssignedComplaints(enrichedDb);
  }
  const dbMap = new Map(enrichedDb.map((c) => [c.id, c]));

  const needsFallback = ids.some((id) => !dbMap.has(id));
  let profileMap = new Map();
  let notifMap = new Map();

  if (needsFallback) {
    const [profiles, notifications] = await Promise.all([
      selectRows('profiles', {}, sb).catch(() => []),
      selectRows(
        'notifications',
        { filters: { user_id: user.id }, orderBy: 'created_at', ascending: false, limit: 100 },
        sb
      ).catch(() => []),
    ]);
    profileMap = new Map(profiles.map((p) => [p.id, p]));
    for (const n of notifications) {
      if (n.reference_id && !notifMap.has(n.reference_id)) {
        notifMap.set(n.reference_id, n);
      }
    }
  }

  const merged = ids.map((id) => {
    const assignment = assignmentByComplaintId.get(id);
    const dbItem = dbMap.get(id) || null;
    if (dbItem) {
      return mergeAssignmentWithComplaint(dbItem, assignment, user, profileMap, notifMap);
    }
    return mergeAssignmentWithComplaint(null, assignment, user, profileMap, notifMap);
  });

  merged.sort((a, b) => {
    const ta = Date.parse(a.updated_at || a.assigned_at || a.created_at || 0) || 0;
    const tb = Date.parse(b.updated_at || b.assigned_at || b.created_at || 0) || 0;
    return tb - ta;
  });

  return merged;
}

export async function getSingleStaffComplaint(complaintId, user, sb) {
  const assignment = await selectOne(
    'complaint_assignments',
    { complaint_id: complaintId, staff_id: user.id },
    sb
  );

  if (!assignment) {
    const existing = await selectOne('complaints', { id: complaintId }, sb).catch(() => null);
    if (existing) {
      return { errorStatus: 403, errorMessage: 'Not assigned to you', complaint: null };
    }
    return { errorStatus: 404, errorMessage: 'Complaint not found', complaint: null };
  }

  const all = await getStaffAssignedComplaints(user, sb);
  const found = all.find((c) => c.id === complaintId) || null;
  if (!found) {
    return { errorStatus: 404, errorMessage: 'Complaint not found', complaint: null };
  }
  return { errorStatus: null, errorMessage: null, complaint: found };
}

export async function syncAdminComplaintAssignments(rawComplaints, sb) {
  if (!Array.isArray(rawComplaints) || rawComplaints.length === 0) return [];

  const assignments = await selectRows(
    'complaint_assignments',
    { orderBy: 'assigned_at', ascending: false },
    sb
  ).catch(() => []);

  const assignmentByComplaint = new Map();
  for (const a of assignments) {
    if (!assignmentByComplaint.has(a.complaint_id)) {
      assignmentByComplaint.set(a.complaint_id, a);
    }
  }

  // Reconcile any staff status updates recorded in complaint_assignments onto complaints
  // when staff could not update complaints directly due to unpatched Supabase RLS.
  for (let i = 0; i < rawComplaints.length; i++) {
    const c = rawComplaints[i];
    const assignment = assignmentByComplaint.get(c.id);
    if (!assignment) continue;
    const mappedStatus = mapStaffStatusToComplaintStatus(assignment.staff_status, c.status);
    const assignmentTs = Date.parse(assignment.updated_at || assignment.assigned_at || 0) || 0;
    const complaintTs = Date.parse(c.updated_at || c.created_at || 0) || 0;
    if (
      mappedStatus &&
      mappedStatus !== c.status &&
      assignmentTs > complaintTs &&
      !['Rejected'].includes(c.status)
    ) {
      const updates = {
        status: mappedStatus,
        resolution_notes: assignment.progress_notes || c.resolution_notes || '',
        updated_at: assignment.updated_at || new Date().toISOString(),
      };
      const updatedRows = await updateRows('complaints', { id: c.id }, updates, sb).catch(() => []);
      if (updatedRows[0]) {
        rawComplaints[i] = updatedRows[0];
      } else {
        rawComplaints[i] = { ...c, ...updates };
      }
    }
  }

  const enriched = await enrichComplaintsList(rawComplaints, sb);
  cacheAssignedComplaints(enriched);
  return enriched;
}
