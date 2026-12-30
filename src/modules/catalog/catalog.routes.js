import { Router } from 'express';
import { WasteCategory, ServiceArea, RecyclingCenter, User } from '../../models/index.js';
import { verifyJWT, requireAdmin } from '../../middleware/auth.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok, requireFields } from '../../utils/helpers.js';

const router = Router();

// ---- Waste categories ----
router.get('/categories/public', asyncHandler(async (req, res) => {
  ok(res, await WasteCategory.find({ isActive: true }).sort({ name: 1 }).lean());
}));
router.get('/categories', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const q = req.query.search ? { name: { $regex: req.query.search, $options: 'i' } } : {};
  ok(res, await WasteCategory.find(q).sort({ createdAt: -1 }).lean());
}));
router.post('/categories', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  requireFields(req.body, ['name', 'pricePerKg']);
  const doc = await WasteCategory.create({ ...req.body, pricePerKg: Number(req.body.pricePerKg) });
  ok(res, doc, 201);
}));
router.put('/categories/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const { _id, createdAt, updatedAt, ...patch } = req.body;
  if (patch.pricePerKg !== undefined) patch.pricePerKg = Number(patch.pricePerKg);
  const doc = await WasteCategory.findByIdAndUpdate(req.params.id, patch, { new: true, runValidators: true });
  if (!doc) throw httpError(404, 'Category not found');
  ok(res, doc);
}));
router.delete('/categories/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const doc = await WasteCategory.findById(req.params.id);
  if (!doc) throw httpError(404, 'Category not found');
  const { CollectionRequest } = await import('../../models/index.js');
  const used = await CollectionRequest.exists({ 'categories.categoryId': String(req.params.id) });
  if (used) { doc.isActive = false; await doc.save(); return ok(res, { ...doc.toObject(), deactivated: true }); }
  await doc.deleteOne();
  ok(res, { deleted: true });
}));

// ---- Service areas ----
router.get('/areas/public', asyncHandler(async (req, res) => {
  ok(res, await ServiceArea.find({ isActive: true }).sort({ city: 1, areaName: 1 }).lean());
}));
router.get('/areas', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  ok(res, await ServiceArea.find({}).sort({ createdAt: -1 }).lean());
}));
router.post('/areas', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  requireFields(req.body, ['areaName']);
  ok(res, await ServiceArea.create(req.body), 201);
}));
router.put('/areas/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const { _id, createdAt, updatedAt, ...patch } = req.body;
  const doc = await ServiceArea.findByIdAndUpdate(req.params.id, patch, { new: true, runValidators: true });
  if (!doc) throw httpError(404, 'Area not found');
  ok(res, doc);
}));
router.delete('/areas/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const doc = await ServiceArea.findById(req.params.id);
  if (!doc) throw httpError(404, 'Area not found');
  const { CollectionRequest } = await import('../../models/index.js');
  const used = await CollectionRequest.exists({ areaId: String(req.params.id) });
  if (used) { doc.isActive = false; await doc.save(); return ok(res, { ...doc.toObject(), deactivated: true }); }
  await doc.deleteOne();
  ok(res, { deleted: true });
}));

// ---- Recycling centers ----
router.get('/centers/public', asyncHandler(async (req, res) => {
  ok(res, await RecyclingCenter.find({ isActive: true }).sort({ centerName: 1 }).lean());
}));
router.get('/centers', verifyJWT, asyncHandler(async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { isActive: true };
  ok(res, await RecyclingCenter.find(filter).sort({ createdAt: -1 }).lean());
}));
router.post('/centers', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  requireFields(req.body, ['centerName']);
  ok(res, await RecyclingCenter.create(req.body), 201);
}));
router.put('/centers/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const { _id, createdAt, updatedAt, ...patch } = req.body;
  const doc = await RecyclingCenter.findByIdAndUpdate(req.params.id, patch, { new: true, runValidators: true });
  if (!doc) throw httpError(404, 'Center not found');
  ok(res, doc);
}));
router.delete('/centers/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const doc = await RecyclingCenter.findByIdAndUpdate(req.params.id, { isActive: false }, { new: true });
  if (!doc) throw httpError(404, 'Center not found');
  ok(res, doc);
}));

// ---- Users / operators (admin) ----
router.get('/users', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.role) filter.role = req.query.role;
  if (req.query.search) filter.$or = [
    { name: { $regex: req.query.search, $options: 'i' } },
    { email: { $regex: req.query.search, $options: 'i' } },
  ];
  const users = await User.find(filter).sort({ createdAt: -1 }).lean();
  ok(res, users.map(({ _id, ...u }) => ({ id: String(_id), ...u })));
}));
router.patch('/users/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  // Role is never changeable via API.
  const patch = {};
  for (const f of ['name', 'phone', 'address', 'image', 'isActive']) if (req.body[f] !== undefined) patch[f] = req.body[f];
  const doc = await User.findByIdAndUpdate(req.params.id, patch, { new: true }).lean();
  if (!doc) throw httpError(404, 'User not found');
  ok(res, { id: String(doc._id), ...doc, _id: undefined });
}));
router.delete('/users/:id', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const { CollectionRequest } = await import('../../models/index.js');
  const used = await CollectionRequest.exists({ $or: [{ customerId: req.params.id }, { assignedOperatorId: req.params.id }] });
  const user = await User.findById(req.params.id);
  if (!user) throw httpError(404, 'User not found');
  if (used) { user.isActive = false; await user.save(); return ok(res, { deactivated: true }); }
  await User.findByIdAndDelete(req.params.id);
  ok(res, { deleted: true });
}));

export default router;
