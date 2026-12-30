import express from 'express';
import cors from 'cors';
import catalogRoutes from './modules/catalog/catalog.routes.js';
import userRoutes from './modules/users/users.routes.js';
import requestRoutes from './modules/requests/requests.routes.js';
import paymentRoutes from './modules/payments/payments.routes.js';
import recyclingRoutes from './modules/recycling/recycling.routes.js';
import notificationRoutes from './modules/notifications/notifications.routes.js';
import analyticsRoutes from './modules/analytics/analytics.routes.js';
import aiRoutes from './modules/aiAssistant/ai.routes.js';
import uploadRoutes from './modules/upload/upload.routes.js';
import { errorHandler, notFound } from './middleware/error.js';

const app = express();
const origins = [process.env.CLIENT_URL || 'http://localhost:3000', 'http://localhost:3000'].filter(Boolean);
app.use(cors({ origin: origins, credentials: true }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (req, res) => res.json({ success: true, data: { status: 'ok', service: 'greenWay API', time: new Date().toISOString() } }));

app.use('/api/auth', userRoutes);              // GET/PATCH /api/auth/me
app.use('/api', catalogRoutes);                // categories, areas, centers, admin users
app.use('/api/requests', requestRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/recycling', recyclingRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/upload', uploadRoutes);

app.use('/api', notFound);
app.use(errorHandler);
export default app;
