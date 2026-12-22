import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const dbConnect = async () => {
    const db = process.env.MONGODB_URI;
    if (!db) {
        throw new Error('MONGODB_URI is not configured');
    }

    await mongoose.connect(db);
    console.log('Connected to MongoDB...');
}

export default dbConnect;
