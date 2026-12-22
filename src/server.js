import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { socketCtrl } from './controllers/socket.controller.js';
import { fileURLToPath } from 'url';
import path, { dirname } from 'path';
import fs from 'fs';
import dotenv from 'dotenv';
import userRouter from './routes/user.routes.js';
import documentRouter from './routes/document.routes.js';
import dbConnect from './utils/dbConnect.js';
import cors from 'cors';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '.env') });

const app = express();
const PORT = process.env.PORT || 8080;
const allowedOrigins = (process.env.CLIENT_ORIGINS || process.env.FRONTEND_URL || '')
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const corsOrigin = allowedOrigins.length > 0 ? allowedOrigins : '*';
const corsOptions = {
  origin: corsOrigin,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
};

app.use(express.json());
app.use(cors(corsOptions));
app.get('/health', (_req, res) => {
  const isDatabaseConnected = mongoose.connection.readyState === 1;
  res.status(isDatabaseConnected ? 200 : 503).json({
    status: isDatabaseConnected ? 'ok' : 'database unavailable',
  });
});

const clientDistPath = path.join(__dirname, 'client', 'dist');
app.use('/api/v1/users', userRouter);
app.use('/api/v1/documents', documentRouter);

app.use('/api', (req, res) => {
  res.status(404).json({ message: 'API route not found' });
});

if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('/*', (req, res) => {
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

const server = createServer(app);

const io = new Server(server, {
  pingTimeout: 60000,
  cors: corsOptions,
});

socketCtrl(io);

const startServer = async () => {
  await dbConnect();
  server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
  });
};

startServer().catch((error) => {
  console.error('Server startup failed:', error);
  process.exitCode = 1;
});
