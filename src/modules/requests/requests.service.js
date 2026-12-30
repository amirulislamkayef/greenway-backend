import { CollectionRequest, WasteCategory, ServiceArea, User } from '../../models/index.js';
import { httpError } from '../../middleware/error.js';
import { notify, round2 } from '../../utils/helpers.js';

export function genRequestNumber() {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `GW-${stamp}-${rand}`;
}

export async function assertAccess(reqDoc, user) {
  if (user.role === 'admin') return;
  if (user.role === 'customer' && String(reqDoc.customerId) === user.id) return;
  if (user.role === 'operator' && String(reqDoc.assignedOperatorId) === user.id) return;
  throw httpError(403, 'You do not have access to this request');
}

export async function createRequest(user, body) {
  if (!Array.isArray(body.categories) || !body.categories.length) throw httpError(400, 'Select at least one waste category');
  if (!body.pickupAddress) throw httpError(400, 'Pickup address is required');
  if (!body.areaId) throw httpError(400, 'Please select a service area');
  const area = await ServiceArea.findById(body.areaId).lean();
  if (!area || area.isActive === false) throw httpError(400, 'Selected area is not available');

  const items = [];
  let estimatedTotalFee = 0;
  for (const c of body.categories) {
    const cat = await WasteCategory.findById(c.categoryId).lean();
    if (!cat || cat.isActive === false) throw httpError(400, `Category ${c.categoryName || ''} is not available`);
    const w = Number(c.estimatedWeight);
    if (!(w > 0)) throw httpError(400, `Estimated weight must be greater than 0 for ${cat.name}`);
    const fee = round2(w * cat.pricePerKg);
    estimatedTotalFee += fee;
    items.push({
      categoryId: String(cat._id), categoryName: cat.name, estimatedWeight: w, actualWeight: null,
      savedPricePerKg: cat.pricePerKg, estimatedFee: fee, finalFee: null,
      optionalDescription: c.optionalDescription || '', wasteImage: c.wasteImage || '',
    });
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const doc = await CollectionRequest.create({
        requestNumber: genRequestNumber(),
        customerId: user.id, customerName: user.name, customerEmail: user.email,
        categories: items, pickupAddress: body.pickupAddress,
        areaId: String(area._id), areaName: `${area.areaName}, ${area.city || ''}`.replace(/,$/, ''),
        preferredPickupDate: body.preferredPickupDate || null,
        preferredTimeSlot: body.preferredTimeSlot || '',
        additionalInstructions: body.additionalInstructions || '',
        estimatedTotalFee: round2(estimatedTotalFee),
        requestStatus: 'REQUESTED', paymentStatus: 'UNPAID',
      });
      const admins = await User.find({ role: 'admin' }).select('_id').lean();
      for (const a of admins) await notify(a._id, 'New collection request', `${user.name} submitted request ${doc.requestNumber}`, 'REQUEST_CREATED', doc._id);
      return doc;
    } catch (e) { if (e.code !== 11000) throw e; }
  }
  throw httpError(500, 'Could not generate a unique request number');
}

const TRANSITIONS = {
  cancel: { from: ['REQUESTED', 'APPROVED', 'SCHEDULED'] },
  approve: { from: ['REQUESTED'] },
  reject: { from: ['REQUESTED', 'APPROVED'] },
  reassign: { from: ['APPROVED', 'SCHEDULED'] },
  schedule: { from: ['APPROVED'] },
  collect: { from: ['SCHEDULED'] },
  complete: { from: ['PAID'] },
};
export function assertTransition(action, doc) {
  if (!TRANSITIONS[action].from.includes(doc.requestStatus)) {
    throw httpError(409, `Cannot ${action} a request with status ${doc.requestStatus}`);
  }
}

export async function approve(user, doc, operatorId) {
  assertTransition('approve', doc);
  const op = await User.findById(operatorId).lean();
  if (!op || op.role !== 'operator' || op.isActive === false) throw httpError(400, 'Select an active operator');
  doc.assignedOperatorId = String(op._id); doc.assignedOperatorName = op.name;
  doc.requestStatus = 'APPROVED';
  await doc.save();
  await notify(doc.customerId, 'Request approved', `Your request ${doc.requestNumber} was approved and assigned to ${op.name}`, 'APPROVED', doc._id);
  await notify(op._id, 'New assigned request', `Request ${doc.requestNumber} was assigned to you`, 'ASSIGNED', doc._id);
  return doc;
}

export async function reject(user, doc, reason) {
  assertTransition('reject', doc);
  doc.requestStatus = 'REJECTED'; doc.rejectionReason = reason || '';
  await doc.save();
  await notify(doc.customerId, 'Request rejected', `Your request ${doc.requestNumber} was rejected${reason ? ': ' + reason : ''}`, 'REJECTED', doc._id);
  return doc;
}

export async function reassign(doc, operatorId) {
  assertTransition('reassign', doc);
  const op = await User.findById(operatorId).lean();
  if (!op || op.role !== 'operator' || op.isActive === false) throw httpError(400, 'Select an active operator');
  doc.assignedOperatorId = String(op._id); doc.assignedOperatorName = op.name;
  // Reassignment before collection returns the request to APPROVED for re-scheduling.
  doc.requestStatus = 'APPROVED'; doc.confirmedPickupDate = null; doc.confirmedTimeSlot = '';
  await doc.save();
  await notify(doc.customerId, 'Operator reassigned', `Request ${doc.requestNumber} is now assigned to ${op.name}`, 'ASSIGNED', doc._id);
  await notify(op._id, 'New assigned request', `Request ${doc.requestNumber} was assigned to you`, 'ASSIGNED', doc._id);
  return doc;
}

export async function customerCancel(user, doc) {
  assertTransition('cancel', doc);
  doc.requestStatus = 'CANCELLED'; doc.cancelledBy = user.role;
  await doc.save();
  if (doc.assignedOperatorId) await notify(doc.assignedOperatorId, 'Request cancelled', `Request ${doc.requestNumber} was cancelled`, 'CANCELLED', doc._id);
  return doc;
}

export async function schedule(doc, { date, slot }) {
  assertTransition('schedule', doc);
  if (!date) throw httpError(400, 'Pickup date is required');
  doc.confirmedPickupDate = date; doc.confirmedTimeSlot = slot || '';
  doc.requestStatus = 'SCHEDULED';
  await doc.save();
  await notify(doc.customerId, 'Pickup scheduled', `Pickup for ${doc.requestNumber} scheduled on ${new Date(date).toDateString()} ${slot || ''}`, 'SCHEDULED', doc._id);
  return doc;
}

export async function collect(doc, body) {
  assertTransition('collect', doc);
  const actual = body.actualWeights || body.categories || [];
  if (!Array.isArray(actual)) throw httpError(400, 'actualWeights array is required');
  let finalFee = 0;
  const byId = new Map(actual.map(a => [String(a.categoryId), a]));
  for (const item of doc.categories.toObject ? doc.categories : doc.categories) { /* items mutated below via doc */ }
  doc.categories.forEach((item) => {
    const a = byId.get(String(item.categoryId));
    if (!a) throw httpError(400, `Actual weight missing for ${item.categoryName}`);
    const w = Number(a.actualWeight ?? a.weight);
    if (!(w >= 0)) throw httpError(400, `Invalid actual weight for ${item.categoryName}`);
    item.actualWeight = w;
    item.finalFee = round2(w * item.savedPricePerKg);
    finalFee += item.finalFee;
  });
  doc.finalCollectionFee = round2(finalFee);
  doc.collectionNotes = body.collectionNotes || '';
  doc.collectionProofImage = body.collectionProofImage || '';
  doc.collectionDate = body.collectionDate || new Date();
  // COLLECTED is the physical collection step; fee calculation immediately
  // moves it to AWAITING_PAYMENT (which is the observable business state).
  doc.requestStatus = 'AWAITING_PAYMENT';
  if (doc.paymentStatus === 'PAID') doc.paymentStatus = 'UNPAID';
  await doc.save();
  await notify(doc.customerId, 'Final fee calculated', `Waste collected for ${doc.requestNumber}. Final fee: $${doc.finalCollectionFee.toFixed(2)}`, 'COLLECTED', doc._id);
  return doc;
}
