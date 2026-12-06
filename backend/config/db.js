import crypto from 'node:crypto';
import { getSupabaseClient } from './supabaseAdmin.js';

const VALID_TABLES = new Set([
  'societies',
  'flats',
  'profiles',
  'visitors',
  'visitor_passes',
  'walkin_requests',
  'otp_verifications',
  'visitor_logs',
  'complaints',
  'complaint_assignments',
  'maintenance_bills',
  'payment_receipts',
  'emergency_alerts',
  'notifications',
  'facilities',
  'facility_bookings',
  'parcels',
  'notices',
]);

function assertValidTable(table) {
  if (!VALID_TABLES.has(table)) {
    throw new Error(`Invalid table name: ${table}`);
  }
}

function assertValidCol(col) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(col)) {
    throw new Error(`Invalid column name: ${col}`);
  }
}

function formatSupabaseError(table, error) {
  if (!error) return null;
  if (error.code === '42501') {
    return new Error(
      `Supabase permission denied on table "${table}". Execute database/migration_supabase_fix.sql in Supabase SQL Editor to grant role permissions and RLS policies.`
    );
  }
  if (error.code === 'PGRST205') {
    return new Error(
      `Table "${table}" does not exist in Supabase schema cache. Execute database/migration_supabase_fix.sql in Supabase SQL Editor.`
    );
  }
  return new Error(error.message || `Supabase error on ${table}`);
}

export async function selectRows(
  table,
  { filters = {}, orderBy = null, ascending = false, limit = null } = {},
  client = null
) {
  assertValidTable(table);
  const sb = client || getSupabaseClient();
  let query = sb.from(table).select('*');

  for (const [col, val] of Object.entries(filters)) {
    assertValidCol(col);
    if (val === null) {
      query = query.is(col, null);
    } else if (Array.isArray(val)) {
      if (val.length === 0) return [];
      query = query.in(col, val);
    } else {
      query = query.eq(col, val);
    }
  }

  if (orderBy) {
    assertValidCol(orderBy);
    query = query.order(orderBy, { ascending });
  }
  if (limit) {
    query = query.limit(Number(limit));
  }

  const { data, error } = await query;
  if (error) throw formatSupabaseError(table, error);
  return data || [];
}

export async function selectOne(table, filters = {}, client = null) {
  const rows = await selectRows(table, { filters, limit: 1 }, client);
  return rows[0] || null;
}

export async function insertRow(table, payload, client = null) {
  assertValidTable(table);
  const sb = client || getSupabaseClient();
  const record = {
    id: payload.id || crypto.randomUUID(),
    ...payload,
  };

  const { data, error } = await sb.from(table).insert(record).select('*').single();
  if (error) throw formatSupabaseError(table, error);
  return data;
}

export async function updateRows(table, filters, updates, client = null) {
  assertValidTable(table);
  if (!updates || Object.keys(updates).length === 0) return [];
  const sb = client || getSupabaseClient();

  let query = sb.from(table).update(updates);
  let hasFilter = false;
  for (const [col, val] of Object.entries(filters)) {
    assertValidCol(col);
    hasFilter = true;
    if (val === null) {
      query = query.is(col, null);
    } else if (Array.isArray(val)) {
      if (val.length === 0) return [];
      query = query.in(col, val);
    } else {
      query = query.eq(col, val);
    }
  }
  if (!hasFilter) {
    throw new Error('updateRows requires at least one filter');
  }

  const { data, error } = await query.select('*');
  if (error) throw formatSupabaseError(table, error);
  return data || [];
}

export async function deleteRows(table, filters, client = null) {
  assertValidTable(table);
  if (!filters || Object.keys(filters).length === 0) {
    throw new Error('deleteRows requires at least one filter');
  }
  const sb = client || getSupabaseClient();

  let query = sb.from(table).delete();
  for (const [col, val] of Object.entries(filters)) {
    assertValidCol(col);
    query = query.eq(col, val);
  }
  const { error } = await query;
  if (error) throw formatSupabaseError(table, error);
  return true;
}
