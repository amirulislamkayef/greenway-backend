import { Router } from 'express';
import { CollectionRequest, RecyclingRecord, RecyclingCenter } from '../../models/index.js';
import { verifyJWT, requireAdmin, requireOperator } from '../../middleware/auth.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok, notify } from '../../utils/helpers.js';

const router = Router();

router.get('/', verifyJWT, asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.requestId) filter.requestId = req.query.requestId;
  if (req.user.role === 'operator') filter.operatorId = req.user.id;
  if (req.user.role === 'customer') {
    const mine = await CollectionRequest.find({ customerId: req.user.id }).select('_id').lean();
    filter.requestId = { $in: mine.map(m => m._id) };
  }
  ok(res, await RecyclingRecord.find(filter).sort({ createdAt: -1 }).lean());
}));

router.post('/', verifyJWT, requireOperator, asyncHandler(async (req, res) => {
  const doc = await CollectionRequest.findById(req.body.requestId);
  if (!doc) throw httpError(404, 'Request not found');
  if (String(doc.assignedOperatorId) !== req.user.id) throw httpError(403, 'Only the assigned operator can record recycling');
  if (!['PAID', 'COMPLETED'].includes(doc.requestStatus)) throw httpError(409, 'Recycling can only be recorded after payment');
  const records = req.body.records;
  if (!Array.isArray(records) || !records.length) throw httpError(400, 'records array is required');
  let centerName = '';
  if (req.body.recyclingCenterId) {
    const c = await RecyclingCenter.findById(req.body.recyclingCenterId).lean();
    if (!c || c.isActive === false) throw httpError(400, 'Selected recycling center is not available');
    centerName = c.centerName;
  }
  const created = [];
  for (const r of records) {
    const item = doc.categories.find(c => String(c.categoryId) === String(r.categoryId));
    if (!item) throw httpError(400, `Category ${r.categoryId} is not part of this request`);
    const actual = Number(r.actualCollectedWeight ?? item.actualWeight);
    const rec = Number(r.recyclableWeight), non = Number(r.nonRecyclableWeight);
    if (![actual, rec, non].every(Number.isFinite) || rec < 0 || non < 0) throw httpError(400, 'Invalid recycling weights');
    if (Math.abs(rec + non - actual) > 0.001) throw httpError(400, `Recyclable + non-recyclable must equal actual weight for ${item.categoryName}`);
    const status = r.processingStatus === 'PROCESSED' ? 'PROCESSED' : 'PENDING';
    const saved = await RecyclingRecord.findOneAndUpdate(
      { requestId: doc._id, categoryId: String(item.categoryId) },
      {
        operatorId: req.user.id, categoryName: item.categoryName,
        actualCollectedWeight: actual, recyclableWeight: rec, nonRecyclableWeight: non,
        recyclingCenterId: req.body.recyclingCenterId || '', recyclingCenterName: centerName,
        processingNotes: r.processingNotes || req.body.processingNotes || '',
        processingStatus: status, processedAt: status === 'PROCESSED' ? new Date() : undefined,
      },
      { upsert: true, new: true, runValidators: true },
    );
    created.push(saved);
  }
  if (created.every(c => c.processingStatus === 'PROCESSED') && created.length === doc.categories.length) {
    await notify(doc.customerId, 'Recycling recorded', `Recycling for ${doc.requestNumber} has been processed`, 'RECYCLING', doc._id);
  }
  ok(res, created, 201);
}));

export default router;
