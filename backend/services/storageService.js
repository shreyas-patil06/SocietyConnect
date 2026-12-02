import crypto from 'node:crypto';
import multer from 'multer';
import {
  STORAGE_BUCKET,
  getSupabaseClient,
} from '../config/supabaseAdmin.js';

const ALLOWED_MIME = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['application/pdf', '.pdf'],
]);

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB max
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(new Error('Only JPG, PNG, WEBP images or PDF files are allowed'));
    }
    return cb(null, true);
  },
});

export async function saveUploadedFile(file, folder = 'general', client = null) {
  if (!file) return '';
  const ext = ALLOWED_MIME.get(file.mimetype) || '.bin';
  const safeFolder = String(folder).replace(/[^a-z0-9_-]/gi, '') || 'general';
  const fileName = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  const relativeObjectPath = `${safeFolder}/${fileName}`;

  const sb = client || getSupabaseClient();
  const { error } = await sb.storage
    .from(STORAGE_BUCKET)
    .upload(relativeObjectPath, file.buffer, {
      contentType: file.mimetype,
      upsert: false,
    });

  if (error) {
    throw new Error(`Supabase Storage upload failed (${STORAGE_BUCKET}): ${error.message}`);
  }

  const { data } = sb.storage.from(STORAGE_BUCKET).getPublicUrl(relativeObjectPath);
  return data.publicUrl;
}
