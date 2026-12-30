import { createRemoteJWKSet, jwtVerify } from 'jose';
import { User } from '../models/index.js';

// Better Auth (Next.js) issues JWTs via its jwt plugin; the JWKS is published
// at <BETTER_AUTH_URL>/api/auth/jwks. We verify the signature with the remote
// JWKS (never trust a decoded payload), then re-read role/isActive from
// MongoDB so role changes/deactivation take effect immediately.
let jwks;
function getJwks() {
  const base = (process.env.BETTER_AUTH_URL || 'http://localhost:3000').replace(/\/$/, '');
  if (!jwks) jwks = createRemoteJWKSet(new URL(`${base}/api/auth/jwks`));
  return jwks;
}

export async function verifyJWT(req, res, next) {
  try {
    const header = req.get('authorization') || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const token = header.slice(7);
    const { payload } = await jwtVerify(token, getJwks());
    const userId = String(payload.sub || '');
    if (!userId) return res.status(401).json({ success: false, message: 'Invalid token' });
    const user = await User.findById(userId).lean();
    if (!user) return res.status(401).json({ success: false, message: 'User not found' });
    if (user.isActive === false) return res.status(403).json({ success: false, message: 'Account is deactivated' });
    req.user = {
      id: String(user._id), name: user.name, email: user.email,
      role: user.role || 'customer', phone: user.phone || '', address: user.address || '',
      image: user.image || '', isActive: user.isActive !== false,
    };
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token' });
  }
}

export const requireAuth = verifyJWT;
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Authentication required' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ success: false, message: 'Access denied for your role' });
  next();
};
export const requireAdmin = requireRole('admin');
export const requireOperator = requireRole('operator');
export const requireCustomer = requireRole('customer');
