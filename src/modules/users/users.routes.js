import { Router } from 'express';
import { User } from '../../models/index.js';
import { verifyJWT } from '../../middleware/auth.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok } from '../../utils/helpers.js';

const router = Router();
const pub = (u) => u && ({ id: String(u._id), name: u.name, email: u.email, role: u.role, phone: u.phone || '', address: u.address || '', image: u.image || '', isActive: u.isActive !== false, createdAt: u.createdAt });

router.get('/me', verifyJWT, asyncHandler(async (req, res) => ok(res, pub(await User.findById(req.user.id).lean()))));
router.patch('/me', verifyJWT, asyncHandler(async (req, res) => {
  const patch = {};
  for (const f of ['name', 'phone', 'address', 'image']) if (typeof req.body[f] === 'string') patch[f] = req.body[f];
  if (!Object.keys(patch).length) throw httpError(400, 'Nothing to update');
  const doc = await User.findByIdAndUpdate(req.user.id, patch, { new: true }).lean();
  ok(res, pub(doc));
}));
export default router;
