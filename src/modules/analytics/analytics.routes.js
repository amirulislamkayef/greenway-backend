import { Router } from 'express';
import { CollectionRequest, Payment, RecyclingRecord, User } from '../../models/index.js';
import { verifyJWT, requireAdmin, requireOperator, requireCustomer } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/error.js';
import { ok, round2 } from '../../utils/helpers.js';

const router = Router();

const sumActualWeight = async (match) => {
  const rows = await CollectionRequest.aggregate([
    { $match: match },
    { $unwind: '$categories' },
    { $group: { _id: null, total: { $sum: { $ifNull: ['$categories.actualWeight', 0] } } } },
  ]);
  return round2(rows[0]?.total || 0);
};

router.get('/admin', verifyJWT, requireAdmin, asyncHandler(async (req, res) => {
  const [customers, operators, totalRequests, pending, scheduled, completed, paidRevenue, monthlyRequests, monthlyRevenue, categoryDist, statusDist, recycling, centerPerf, areaStats] = await Promise.all([
    User.countDocuments({ role: 'customer' }),
    User.countDocuments({ role: 'operator' }),
    CollectionRequest.countDocuments({}),
    CollectionRequest.countDocuments({ requestStatus: 'REQUESTED' }),
    CollectionRequest.countDocuments({ requestStatus: 'SCHEDULED' }),
    CollectionRequest.countDocuments({ requestStatus: 'COMPLETED' }),
    Payment.aggregate([{ $match: { paymentStatus: 'PAID' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    CollectionRequest.aggregate([
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } }, { $limit: 12 },
      { $project: { _id: 0, label: '$_id', count: 1 } },
    ]),
    Payment.aggregate([
      { $match: { paymentStatus: 'PAID' } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, total: { $sum: '$amount' } } },
      { $sort: { _id: 1 } }, { $limit: 12 },
      { $project: { _id: 0, label: '$_id', total: 1 } },
    ]),
    CollectionRequest.aggregate([
      { $unwind: '$categories' },
      { $group: { _id: '$categories.categoryName', weight: { $sum: { $ifNull: ['$categories.actualWeight', '$categories.estimatedWeight'] } }, fee: { $sum: { $ifNull: ['$categories.finalFee', '$categories.estimatedFee'] } } } },
      { $project: { _id: 0, name: '$_id', weight: 1, fee: 1 } }, { $sort: { weight: -1 } },
    ]),
    CollectionRequest.aggregate([{ $group: { _id: '$requestStatus', count: { $sum: 1 } } }, { $project: { _id: 0, status: '$_id', count: 1 } }]),
    RecyclingRecord.aggregate([{ $group: { _id: null, recyclable: { $sum: '$recyclableWeight' }, nonRecyclable: { $sum: '$nonRecyclableWeight' } } }, { $project: { _id: 0, recyclable: 1, nonRecyclable: 1 } }]),
    RecyclingRecord.aggregate([
      { $match: { recyclingCenterName: { $ne: '' } } },
      { $group: { _id: '$recyclingCenterName', recyclable: { $sum: '$recyclableWeight' }, total: { $sum: '$actualCollectedWeight' } } },
      { $project: { _id: 0, center: '$_id', recyclable: 1, total: 1 } }, { $sort: { recyclable: -1 } },
    ]),
    CollectionRequest.aggregate([{ $group: { _id: { $ifNull: ['$areaName', 'Unspecified'] }, count: { $sum: 1 } } }, { $project: { _id: 0, area: '$_id', count: 1 } }, { $sort: { count: -1 } }, { $limit: 8 }]),
  ]);
  ok(res, {
    totalCustomers: customers, totalOperators: operators, totalRequests, pendingRequests: pending,
    scheduledPickups: scheduled, completedRequests: completed,
    totalWasteCollected: await sumActualWeight({}),
    totalRecycled: round2(recycling[0]?.recyclable || 0), totalNonRecycled: round2(recycling[0]?.nonRecyclable || 0),
    totalRevenue: round2(paidRevenue[0]?.total || 0),
    monthlyRequests, monthlyRevenue, categoryDistribution: categoryDist,
    statusDistribution: statusDist, centerPerformance: centerPerf, areaStats,
  });
}));

router.get('/operator', verifyJWT, requireOperator, asyncHandler(async (req, res) => {
  const match = { assignedOperatorId: req.user.id };
  const [total, assignedNew, scheduled, collected, completed, categoryDist] = await Promise.all([
    CollectionRequest.countDocuments(match),
    CollectionRequest.countDocuments({ ...match, requestStatus: 'APPROVED' }),
    CollectionRequest.countDocuments({ ...match, requestStatus: 'SCHEDULED' }),
    CollectionRequest.countDocuments({ ...match, requestStatus: { $in: ['COLLECTED', 'AWAITING_PAYMENT'] } }),
    CollectionRequest.countDocuments({ ...match, requestStatus: 'COMPLETED' }),
    CollectionRequest.aggregate([
      { $match: match }, { $unwind: '$categories' },
      { $group: { _id: '$categories.categoryName', weight: { $sum: { $ifNull: ['$categories.actualWeight', '$categories.estimatedWeight'] } } } },
      { $project: { _id: 0, name: '$_id', weight: 1 } }, { $sort: { weight: -1 } },
    ]),
  ]);
  ok(res, { totalAssignedRequests: total, newAssignedRequests: assignedNew, scheduledPickups: scheduled, collectedRequests: collected, completedRequests: completed, totalCollectedWeight: await sumActualWeight(match), categoryDistribution: categoryDist });
}));

router.get('/customer', verifyJWT, requireCustomer, asyncHandler(async (req, res) => {
  const match = { customerId: req.user.id };
  const [total, pending, scheduled, completed] = await Promise.all([
    CollectionRequest.countDocuments(match),
    CollectionRequest.countDocuments({ ...match, requestStatus: { $in: ['REQUESTED', 'APPROVED'] } }),
    CollectionRequest.countDocuments({ ...match, requestStatus: 'SCHEDULED' }),
    CollectionRequest.countDocuments({ ...match, requestStatus: 'COMPLETED' }),
  ]);
  const paid = await Payment.aggregate([{ $match: { customerId: req.user.id, paymentStatus: 'PAID' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]);
  ok(res, { totalRequests: total, pendingRequests: pending, scheduledPickups: scheduled, completedCollections: completed, totalWasteCollected: await sumActualWeight(match), totalAmountPaid: round2(paid[0]?.total || 0) });
}));

export default router;
