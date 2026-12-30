import mongoose from 'mongoose';

const { Schema, model, models } = mongoose;

// Better Auth owns the `user` collection (Mongo adapter). This read-model maps
// to it so Express can re-read the authoritative role/isActive from MongoDB.
const userSchema = new Schema({
  name: String, email: String, emailVerified: Boolean, image: String,
  phone: String, address: String, role: String, isActive: { type: Boolean, default: true },
}, { collection: 'user', strict: false, timestamps: true });
export const User = models.User || model('User', userSchema);

const categorySchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  description: String, image: String,
  acceptedWasteExamples: { type: [String], default: [] },
  pricePerKg: { type: Number, required: true, min: 0 },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
categorySchema.index({ isActive: 1 });
export const WasteCategory = models.WasteCategory || model('WasteCategory', categorySchema);

const areaSchema = new Schema({
  areaName: { type: String, required: true, trim: true },
  city: String, description: String, isActive: { type: Boolean, default: true },
}, { timestamps: true });
export const ServiceArea = models.ServiceArea || model('ServiceArea', areaSchema);

const centerSchema = new Schema({
  centerName: { type: String, required: true, trim: true },
  location: String, description: String, isActive: { type: Boolean, default: true },
}, { timestamps: true });
export const RecyclingCenter = models.RecycleCenter || model('RecycleCenter', centerSchema);

const categoryItemSchema = new Schema({
  categoryId: String, categoryName: String,
  estimatedWeight: { type: Number, default: 0 }, actualWeight: { type: Number, default: null },
  savedPricePerKg: { type: Number, required: true },
  estimatedFee: { type: Number, default: 0 }, finalFee: { type: Number, default: null },
  optionalDescription: String, wasteImage: String,
}, { _id: false });

export const REQUEST_STATUSES = ['REQUESTED','APPROVED','REJECTED','SCHEDULED','COLLECTED','AWAITING_PAYMENT','PAID','COMPLETED','CANCELLED'];

const requestSchema = new Schema({
  requestNumber: { type: String, unique: true, required: true },
  customerId: { type: String, required: true, index: true },
  customerName: String, customerEmail: String,
  assignedOperatorId: { type: String, default: null, index: true },
  assignedOperatorName: String,
  categories: { type: [categoryItemSchema], default: [] },
  pickupAddress: { type: String, required: true },
  areaId: String, areaName: String,
  preferredPickupDate: Date, preferredTimeSlot: String,
  confirmedPickupDate: Date, confirmedTimeSlot: String,
  additionalInstructions: String,
  estimatedTotalFee: { type: Number, default: 0 },
  finalCollectionFee: { type: Number, default: null },
  collectionNotes: String, collectionProofImage: String, collectionDate: Date,
  rejectionReason: String, cancelledBy: String,
  requestStatus: { type: String, enum: REQUEST_STATUSES, default: 'REQUESTED', index: true },
  paymentStatus: { type: String, enum: ['UNPAID','PENDING','PAID','FAILED'], default: 'UNPAID', index: true },
}, { timestamps: true });
requestSchema.index({ customerId: 1, createdAt: -1 });
requestSchema.index({ paymentStatus: 1, requestStatus: 1 });
export const CollectionRequest = models.CollectionRequest || model('CollectionRequest', requestSchema);

const paymentSchema = new Schema({
  requestId: { type: Schema.Types.ObjectId, ref: 'CollectionRequest', required: true, index: true },
  customerId: { type: String, required: true, index: true },
  transactionId: { type: String, required: true, unique: true },
  stripeSessionId: String,
  amount: { type: Number, required: true }, currency: { type: String, default: 'usd' },
  paymentMethod: { type: String, default: 'stripe' },
  paymentStatus: { type: String, enum: ['PENDING','PAID','FAILED'], default: 'PENDING' },
  gatewayResponse: Schema.Types.Mixed,
}, { timestamps: true });
export const Payment = models.Payment || model('Payment', paymentSchema);

const recyclingSchema = new Schema({
  requestId: { type: Schema.Types.ObjectId, ref: 'CollectionRequest', required: true, index: true },
  operatorId: String, categoryId: String, categoryName: String,
  actualCollectedWeight: { type: Number, required: true, min: 0 },
  recyclableWeight: { type: Number, required: true, min: 0 },
  nonRecyclableWeight: { type: Number, required: true, min: 0 },
  recyclingCenterId: String, recyclingCenterName: String,
  processingNotes: String,
  processingStatus: { type: String, enum: ['PENDING','PROCESSED'], default: 'PENDING' },
  processedAt: Date,
}, { timestamps: true });
export const RecyclingRecord = models.RecycleRecord || model('RecycleRecord', recyclingSchema);

const notificationSchema = new Schema({
  userId: { type: String, required: true, index: true },
  title: String, message: String, type: String,
  isRead: { type: Boolean, default: false, index: true },
  relatedRequestId: String,
}, { timestamps: true });
export const Notification = models.Notification || model('Notification', notificationSchema);
