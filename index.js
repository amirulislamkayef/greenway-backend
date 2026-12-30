import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { MongoClient, ObjectId } from 'mongodb';
import 'dotenv/config';


let mongoClient;
let connectPromise;
function getMongoClient() {
  if (!mongoClient) {
    mongoClient = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 10, minPoolSize: 0, serverSelectionTimeoutMS: 10000 });
  }
  if (!connectPromise) {
    connectPromise = mongoClient.connect().catch((err) => { connectPromise = null; throw err; });
  }
  return connectPromise;
}
async function getDb() {
  await getMongoClient();
  return mongoClient.db(process.env.MONGODB_DB || 'greenway');
}

const app = express();
const port = process.env.PORT || 5000;
const CLIENT_URL = (process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/$/, '');

app.use(cors({
  origin: [CLIENT_URL, 'http://localhost:3000'],
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

// ---------- helpers ----------
const fail = (res, status, message) => res.status(status).json({ success: false, message });
const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

// Fallback 404 for unknown API routes
app.use('/api', (req, res) => fail(res, 404, 'API endpoint not found'));

// ---------- boot ----------
const db = await getDb();
await initIndexes(db);
console.log('Connected to MongoDB (singleton client), indexes ready');
app.listen(port, () => console.log(`Greenway API running on port ${port}`));

export default app
