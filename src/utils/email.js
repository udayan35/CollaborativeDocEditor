import nodemailer from 'nodemailer';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import {gmailContent} from './emailTemplate.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });



export const generateverificationToken = (email) => {
    const secretKey = process.env.JWT_SECRET;
    if (!secretKey) {
        throw new Error('JWT_SECRET is not configured. Add a strong secret to src/.env and restart the server.');
    }

    return jwt.sign({ email: email }, secretKey, { expiresIn: '1d' })
}


export const sendVerificationEmail = async (recipientEmail, verificationToken, username) => {
    if (!process.env.EMAIL || !process.env.PASSWORD) {
        throw new Error('Email credentials are not configured in .env');
    }

    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.EMAIL,
            pass: process.env.PASSWORD,
        }
    });

    const emailcontent = gmailContent(verificationToken, username);

    await transporter.sendMail({
        from: process.env.EMAIL,
        to: recipientEmail,
        subject: 'Email Verification',
        html: emailcontent
    });
}
