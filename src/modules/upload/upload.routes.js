import { Router } from 'express';
import multer from 'multer';
import { verifyJWT } from '../../middleware/auth.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok } from '../../utils/helpers.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) cb(httpError(400, 'Only JPG, PNG, WebP or GIF images are allowed'));
    else cb(null, true);
  },
});

// ImgBB (existing project credential) acts as the image host; URLs are stored in MongoDB.
router.post('/image', verifyJWT, upload.single('image'), asyncHandler(async (req, res) => {
  if (!req.file) throw httpError(400, 'No image file provided');
  const key = process.env.IMGBB_API_KEY;
  if (!key) throw httpError(503, 'Image upload is not configured');
  const form = new FormData();
  form.append('image', req.file.buffer.toString('base64'));
  form.append('name', `greenway-${Date.now()}`);
  const upstream = await fetch(`https://api.imgbb.com/1/upload?key=${key}`, { method: 'POST', body: form });
  const json = await upstream.json().catch(() => null);
  if (!upstream.ok || !json?.success) throw httpError(502, json?.error?.message || 'Image upload failed');
  ok(res, { url: json.data.url, displayUrl: json.data.display_url || json.data.url, deleteUrl: json.data.delete_url || '' }, 201);
}));

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ success: false, message: err.code === 'LIMIT_FILE_SIZE' ? 'Image must be under 5MB' : err.message });
  next(err);
});

export default router;
