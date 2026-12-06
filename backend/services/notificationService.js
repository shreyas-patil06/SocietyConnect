import { insertRow, selectRows } from '../config/db.js';

export async function createNotification(
  {
    userId,
    societyId = null,
    title,
    message,
    type = 'info',
    referenceId = null,
  },
  client = null
) {
  if (!userId) return null;
  try {
    return await insertRow(
      'notifications',
      {
        user_id: userId,
        society_id: societyId,
        title,
        message,
        type,
        reference_id: referenceId,
        is_read: false,
        created_at: new Date().toISOString(),
      },
      client
    );
  } catch (err) {
    console.warn('[SocietyConnect] Secondary notification skipped:', err.message);
    return null;
  }
}

export async function notifyRole(
  {
    societyId,
    role,
    title,
    message,
    type = 'info',
    referenceId = null,
  },
  client = null
) {
  const filters = { role, is_active: true };
  if (societyId) filters.society_id = societyId;
  const users = await selectRows('profiles', { filters }, client);
  const results = [];
  for (const user of users) {
    const n = await createNotification(
      {
        userId: user.id,
        societyId: user.society_id || societyId,
        title,
        message,
        type,
        referenceId,
      },
      client
    );
    results.push(n);
  }
  return results;
}
