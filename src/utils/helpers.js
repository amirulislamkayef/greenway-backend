import { Notification } from '../models/index.js';
import { httpError } from '../middleware/error.js';

export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export function parsePagination(req) {
  const page = Math.max(1, parseInt(req.query.page || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize || '10', 10) || 10));
  return { page, pageSize, skip: (page - 1) * pageSize };
}
export async function paginate(res, Model, filter, { sort = { createdAt: -1 } } = {}) {
  const { page, pageSize, skip } = parsePagination(res.req);
  const [items, totalResults] = await Promise.all([
    Model.find(filter).sort(sort).skip(skip).limit(pageSize).lean(),
    Model.countDocuments(filter),
  ]);
  return ok(res, { items, currentPage: page, totalPages: Math.max(1, Math.ceil(totalResults / pageSize)), totalResults, pageSize });
}

export async function notify(userId, title, message, type, relatedRequestId) {
  if (!userId) return;
  await Notification.create({ userId: String(userId), title, message, type, relatedRequestId: relatedRequestId ? String(relatedRequestId) : undefined });
}

export function requireFields(body, fields) {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || String(body[f]).trim() === '') {
      throw httpError(400, `${f} is required`);
    }
  }
}
export const round2 = (n) => Math.round(Number(n) * 100) / 100;
