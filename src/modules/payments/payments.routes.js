import { Router } from 'express';
import Stripe from 'stripe';
import { CollectionRequest, Payment } from '../../models/index.js';
import { verifyJWT, requireCustomer, requireAdmin } from '../../middleware/auth.js';
import { asyncHandler, httpError } from '../../middleware/error.js';
import { ok, notify, parsePagination } from '../../utils/helpers.js';

const router = Router();
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const clientUrl = () => (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');

router.post('/create-session', verifyJWT, requireCustomer, asyncHandler(async (req, res) => {
  if (!stripe) throw httpError(503, 'Stripe is not configured on the server');
  const doc = await CollectionRequest.findById(req.body.requestId);
  if (!doc) throw httpError(404, 'Request not found');
  if (String(doc.customerId) !== req.user.id) throw httpError(403, 'You can only pay for your own requests');
  if (doc.requestStatus !== 'AWAITING_PAYMENT') throw httpError(409, `Request is not awaiting payment (status: ${doc.requestStatus})`);
  if (doc.paymentStatus === 'PAID') throw httpError(409, 'Request already paid');
  const amount = Number(doc.finalCollectionFee);
  if (!(amount > 0)) throw httpError(400, 'Invalid final collection fee');
  const origin = clientUrl();
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: doc.customerEmail || req.user.email,
    line_items: [{
      price_data: { currency: 'usd', unit_amount: Math.round(amount * 100), product_data: { name: `greenWay collection ${doc.requestNumber}` } },
      quantity: 1,
    }],
    success_url: `${origin}/payment-success?session_id={CHECKOUT_SESSION_ID}&requestId=${doc._id}`,
    cancel_url: `${origin}/payment-cancel?requestId=${doc._id}`,
    metadata: { requestId: String(doc._id), requestNumber: doc.requestNumber, customerId: req.user.id },
    payment_intent_data: { receipt_email: doc.customerEmail || req.user.email },
  });
  doc.paymentStatus = 'PENDING'; await doc.save();
  ok(res, { url: session.url, sessionId: session.id }, 201);
}));

router.post('/verify', verifyJWT, requireCustomer, asyncHandler(async (req, res) => {
  if (!stripe) throw httpError(503, 'Stripe is not configured on the server');
  const sessionId = req.body.sessionId || req.body.session_id;
  if (!sessionId) throw httpError(400, 'sessionId is required');
  // Never trust the browser: retrieve and verify the session with Stripe.
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
  if (session.payment_status !== 'paid') throw httpError(402, 'Payment is not completed');
  const requestId = session.metadata?.requestId;
  const customerId = session.metadata?.customerId;
  if (!requestId || customerId !== req.user.id) throw httpError(403, 'Payment does not belong to this account');
  const doc = await CollectionRequest.findById(requestId);
  if (!doc || String(doc.customerId) !== req.user.id) throw httpError(404, 'Request not found');
  if (doc.paymentStatus === 'PAID') {
    const existing = await Payment.findOne({ requestId: doc._id, paymentStatus: 'PAID' }).lean();
    return ok(res, { request: doc, payment: existing, alreadyPaid: true });
  }
  const expected = Math.round(Number(doc.finalCollectionFee) * 100);
  if (session.amount_total !== expected) throw httpError(400, 'Paid amount does not match the collection fee');
  const duplicate = await Payment.findOne({ transactionId: String(session.payment_intent?.id || session.id) });
  if (duplicate) throw httpError(409, 'Transaction already processed');
  const payment = await Payment.create({
    requestId: doc._id, customerId: req.user.id,
    transactionId: String(session.payment_intent?.id || session.id), stripeSessionId: session.id,
    amount: Number(doc.finalCollectionFee), currency: (session.currency || 'usd').toLowerCase(),
    paymentMethod: 'stripe', paymentStatus: 'PAID',
    gatewayResponse: { paymentStatus: session.payment_status, amountTotal: session.amount_total, currency: session.currency },
  });
  doc.paymentStatus = 'PAID'; doc.requestStatus = 'PAID';
  await doc.save();
  await notify(doc.customerId, 'Payment completed', `Payment of $${doc.finalCollectionFee} received for ${doc.requestNumber}`, 'PAYMENT', doc._id);
  ok(res, { request: doc, payment });
}));

router.get('/', verifyJWT, asyncHandler(async (req, res) => {
  const filter = req.user.role === 'admin' ? {} : { customerId: req.user.id };
  const { page, pageSize, skip } = parsePagination(req);
  const [items, totalResults] = await Promise.all([
    Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(),
    Payment.countDocuments(filter),
  ]);
  // Enrich with request numbers
  const enriched = await Promise.all(items.map(async (p) => {
    const r = await CollectionRequest.findById(p.requestId).select('requestNumber').lean();
    return { ...p, requestNumber: r?.requestNumber || '' };
  }));
  ok(res, { items: enriched, currentPage: page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults, pageSize });
}));

export default router;
