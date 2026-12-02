import express from 'express';
import {
  deleteRows,
  insertRow,
  selectOne,
  selectRows,
  updateRows,
} from '../config/db.js';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { notifyRole } from '../services/notificationService.js';

const router = express.Router();

const VALID_CATEGORIES = ['Notice', 'Event', 'Maintenance', 'Emergency'];

// List society notices & events (all authenticated roles)
router.get('/', requireAuth, async (req, res) => {
  try {
    const sb = req.supabase;
    const filters = req.user.society_id ? { society_id: req.user.society_id } : {};
    const [notices, profiles] = await Promise.all([
      selectRows('notices', { filters, orderBy: 'created_at', ascending: false }, sb),
      selectRows('profiles', {}, sb),
    ]);

    const profMap = new Map(profiles.map((p) => [p.id, p]));
    const enriched = notices
      .map((n) => ({
        ...n,
        author_name: profMap.get(n.created_by)?.full_name || 'Society Admin',
      }))
      .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned));

    res.json({ notices: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin publishes a notice or community event
router.post('/', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const {
      title,
      category = 'Notice',
      content,
      event_date = null,
      location = '',
      is_pinned = false,
    } = req.body || {};

    const cleanTitle = String(title || '').trim();
    const cleanContent = String(content || '').trim();
    if (!cleanTitle || cleanTitle.length < 3) {
      return res.status(400).json({ error: 'Notice title must be at least 3 characters' });
    }
    if (!cleanContent || cleanContent.length < 5) {
      return res.status(400).json({ error: 'Notice content is required' });
    }
    if (!VALID_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: 'Invalid category' });
    }

    const societyId = req.user.society_id || (await selectRows('societies', { limit: 1 }, sb))[0]?.id;
    if (!societyId) return res.status(400).json({ error: 'Society not found' });

    const now = new Date().toISOString();
    const notice = await insertRow(
      'notices',
      {
        society_id: societyId,
        created_by: req.user.id,
        title: cleanTitle,
        category,
        content: cleanContent,
        event_date: event_date || null,
        location: String(location || '').trim(),
        is_pinned: Boolean(is_pinned),
        created_at: now,
        updated_at: now,
      },
      sb
    );

    await Promise.all([
      notifyRole(
        {
          societyId,
          role: 'resident',
          title: `${category}: ${cleanTitle}`,
          message: cleanContent.slice(0, 140),
          type: 'system',
          referenceId: notice.id,
        },
        sb
      ),
      notifyRole(
        {
          societyId,
          role: 'guard',
          title: `${category}: ${cleanTitle}`,
          message: cleanContent.slice(0, 140),
          type: 'system',
          referenceId: notice.id,
        },
        sb
      ),
    ]);

    res.status(201).json({ notice: { ...notice, author_name: req.user.full_name } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin updates or pins/unpins notice
router.patch('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const notice = await selectOne('notices', { id: req.params.id }, sb);
    if (!notice) return res.status(404).json({ error: 'Notice not found' });

    const { title, category, content, event_date, location, is_pinned } = req.body || {};
    const updates = { updated_at: new Date().toISOString() };
    if (title && String(title).trim().length >= 3) updates.title = String(title).trim();
    if (category && VALID_CATEGORIES.includes(category)) updates.category = category;
    if (content && String(content).trim().length >= 5) updates.content = String(content).trim();
    if (event_date !== undefined) updates.event_date = event_date || null;
    if (location !== undefined) updates.location = String(location).trim();
    if (is_pinned !== undefined) updates.is_pinned = Boolean(is_pinned);

    const updated = await updateRows('notices', { id: notice.id }, updates, sb);
    res.json({ notice: updated[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin deletes notice
router.delete('/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    const sb = req.supabase;
    const notice = await selectOne('notices', { id: req.params.id }, sb);
    if (!notice) return res.status(404).json({ error: 'Notice not found' });
    await deleteRows('notices', { id: notice.id }, sb);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
