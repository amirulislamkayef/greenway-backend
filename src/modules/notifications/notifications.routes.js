import { Router } from 'express';
import { Notification, CollectionRequest } from '../../models/index.js';
import { verifyJWT } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/error.js';
import { ok } from '../../utils/helpers.js';

const router = Router();
router.get('/', verifyJWT, asyncHandler(async (req, res) => {
  const items = await Notification.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(50).lean();
  const enriched = await Promise.all(items.map(async (n) => {
    let requestNumber = '';
    if (n.relatedRequestId) { const r = await CollectionRequest.findById(n.relatedRequestId).select('requestNumber').lean().catch(() => null); requestNumber = r?.requestNumber || ''; }
    return { ...n, requestNumber };
  }));
  ok(res, enriched);
}));
router.get('/unread-count', verifyJWT, asyncHandler(async (req, res) => {
  ok(res, { count: await Notification.countDocuments({ userId: req.user.id, isRead: false }) });
}));
router.patch('/read-all', verifyJWT, asyncHandler(async (req, res) => {
  await Notification.updateMany({ userId: req.user.id, isRead: false }, { isRead: true });
  ok(res, { updated: true });
}));
router.patch('/:id/read', verifyJWT, asyncHandler(async (req, res) => {
  await Notification.findOneAndUpdate({ _id: req.params.id, userId: req.user.id }, { isRead: true });
  ok(res, { updated: true });
}));
export default router;
