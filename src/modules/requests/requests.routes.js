import { Router } from 'express';
import { CollectionRequest } from '../../models/index.js';
import { verifyJWT, requireAdmin, requireCustomer, requireOperator, requireRole } from '../../middleware/auth.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok, parsePagination } from '../../utils/helpers.js';
import * as svc from './requests.service.js';

const router = Router();

function listFilter(user, q) {
  const filter = {};
  if (user.role === 'customer') filter.customerId = user.id;
  if (user.role === 'operator') filter.assignedOperatorId = user.id;
  const or = [];
  if (q.search) or.push({ requestNumber: { $regex: q.search, $options: 'i' } }, { customerName: { $regex: q.search, $options: 'i' } }, { customerEmail: { $regex: q.search, $options: 'i' } });
  if (or.length) filter.$or = or;
  if (q.status) filter.requestStatus = q.status;
  if (q.paymentStatus) filter.paymentStatus = q.paymentStatus;
  if (q.operatorId && user.role === 'admin') filter.assignedOperatorId = q.operatorId;
  if (q.areaId) filter.areaId = q.areaId;
  if (q.from || q.to) {
    filter.createdAt = {};
    if (q.from) filter.createdAt.$gte = new Date(q.from);
    if (q.to) filter.createdAt.$lte = new Date(q.to);
  }
  return filter;
}

router.post('/', verifyJWT, requireCustomer, asyncHandler(async (req, res) => ok(res, await svc.createRequest(req.user, req.body), 201)));

router.get('/', verifyJWT, asyncHandler(async (req, res) => {
  const { page, pageSize, skip } = parsePagination(req);
  const filter = listFilter(req.user, req.query);
  const sort = req.query.sort === 'oldest' ? { createdAt: 1 } : { createdAt: -1 };
  const [items, totalResults] = await Promise.all([
    CollectionRequest.find(filter).sort(sort).skip(skip).limit(pageSize).lean(),
    CollectionRequest.countDocuments(filter),
  ]);
  ok(res, { items, currentPage: page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults, pageSize });
}));

async function load(req) {
  const doc = await CollectionRequest.findById(req.params.id);
  if (!doc) throw httpError(404, 'Request not found');
  return doc;
}

router.get('/:id', verifyJWT, asyncHandler(async (req, res) => {
  const doc = await load(req);
  await svc.assertAccess(doc, req.user);
  ok(res, doc);
}));

router.post('/:id/cancel', verifyJWT, requireRole('customer', 'admin'), asyncHandler(async (req, res) => {
  const doc = await load(req);
  await svc.assertAccess(doc, req.user);
  ok(res, await svc.customerCancel(req.user, doc));
}));

router.post('/:id/approve', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const doc = await load(req);
  if (!req.body.operatorId) throw httpError(400, 'operatorId is required');
  ok(res, await svc.approve(req.user, doc, req.body.operatorId));
}));
router.post('/:id/reject', verifyJWT, requireAdmin, asyncHandler(async (req, res) => ok(res, await svc.reject(req.user, await load(req), req.body.reason))));
router.post('/:id/reassign', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const doc = await load(req);
  if (!req.body.operatorId) throw httpError(400, 'operatorId is required');
  ok(res, await svc.reassign(doc, req.body.operatorId));
}));
router.post('/:id/schedule', verifyJWT, requireOperator, asyncHandler(async (req, res) => {
  const doc = await load(req);
  await svc.assertAccess(doc, req.user);
  ok(res, await svc.schedule(doc, { date: req.body.confirmedPickupDate || req.body.date, slot: req.body.confirmedTimeSlot || req.body.slot }));
}));
router.post('/:id/collect', verifyJWT, requireOperator, asyncHandler(async (req, res) => {
  const doc = await load(req);
  await svc.assertAccess(doc, req.user);
  ok(res, await svc.collect(doc, req.body));
}));
router.post('/:id/complete', verifyJWT, requireOperator, asyncHandler(async (req, res) => {
  const doc = await load(req);
  await svc.assertAccess(doc, req.user);
  svc.assertTransition('complete', doc);
  const { RecyclingRecord } = await import('../../models/index.js');
  const records = await RecyclingRecord.find({ requestId: doc._id }).lean();
  const processedCats = new Set(records.filter(r => r.processingStatus === 'PROCESSED').map(r => String(r.categoryId)));
  const missing = doc.categories.filter(c => !processedCats.has(String(c.categoryId)));
  if (missing.length) throw httpError(409, `All categories must be processed before completion. Missing: ${missing.map(m => m.categoryName).join(', ')}`);
  doc.requestStatus = 'COMPLETED';
  await doc.save();
  const { notify } = await import('../../utils/helpers.js');
  await notify(doc.customerId, 'Collection completed', `Request ${doc.requestNumber} has been completed. Thank you for recycling with greenWay!`, 'COMPLETED', doc._id);
  ok(res, doc);
}));

export default router;
