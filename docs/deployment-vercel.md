# Deploy the client to Vercel

This project uses Express and Socket.IO for its API and real-time collaboration. Deploy the React/Vite client to Vercel and run the backend as a persistent Node.js web service (for example, Render, Railway, or Fly.io). Do not deploy the current Socket.IO server as a Vercel Function: serverless functions are not a persistent WebSocket server.

## 1. Prepare MongoDB

1. Create a MongoDB Atlas cluster (or use another managed MongoDB service).
2. Create a database user with a strong password. Do not reuse a personal account password.
3. Configure Atlas Network Access to allow the backend host to connect. Prefer the backend provider's static outbound IPs where available; avoid opening database access broadly unless required by the provider.
4. Copy the application connection string. Replace the username, password, and database name, and URL-encode special characters in the credentials.

## 2. Deploy the backend to a persistent Node.js host

Create a Web Service from the GitHub repository with these settings:

| Setting | Value |
| --- | --- |
| Root directory | `src` |
| Runtime | Node.js |
| Build command | `npm ci` |
| Start command | `npm start` |
| Health check path | `/health` |

Add these environment variables in the backend provider's service settings. Do not commit production values in `.env` files.

| Variable | Example / purpose |
| --- | --- |
| `MONGODB_URI` | Atlas connection string for the production database |
| `JWT_SECRET` | A new, randomly generated secret with at least 32 random bytes |
| `JWT_EXPIRES_IN` | `24h` |
| `EMAIL` | SMTP sender email used for verification messages |
| `PASSWORD` | Provider-approved SMTP/app password |
| `BACKEND_URL` | `https://YOUR-BACKEND-HOST/api/v1` (no trailing slash) |
| `FRONTEND_URL` | `https://YOUR-APP.vercel.app` (no trailing slash) |
| `CLIENT_ORIGINS` | Comma-separated Vercel origins allowed by API and Socket.IO CORS |

`PORT` is supplied by most Node.js hosting providers. The app defaults to port `8080` if it is not supplied. Use the same backend base URL for the email verification link and the client environment below.

After deployment, visit `https://YOUR-BACKEND-HOST/health`. It should return HTTP 200 with `{"status":"ok"}` after MongoDB connects. If it returns 503, check the database URI, Atlas network access, and backend logs.

## 3. Deploy the client to Vercel

1. Import the GitHub repository into Vercel.
2. Set **Root Directory** to `src/client`.
3. Select **Vite** as the framework preset.
4. Use these build settings:
   - Install command: `npm install`
   - Build command: `npm run build`
   - Output directory: `dist`
5. Add these environment variables in Vercel's project settings for Production (and Preview if desired):

   | Variable | Value |
   | --- | --- |
   | `VITE_APP_BACKEND_URL` | `https://YOUR-BACKEND-HOST/api/v1` |
   | `VITE_APP_SOCKET_URL` | `https://YOUR-BACKEND-HOST` |

6. Deploy the project. `src/client/vercel.json` provides the SPA fallback so routes such as `/home` and `/edit/:id` work on direct visits and browser refreshes.
7. Copy the deployed Vercel origin (scheme and hostname only) into the backend's `FRONTEND_URL` and `CLIENT_ORIGINS`, then redeploy the backend if those values changed.
8. Redeploy the Vercel client after changing either `VITE_` variable. Vite embeds those values into the generated JavaScript at build time.

For Vercel Preview deployments, add the exact preview origin(s) to `CLIENT_ORIGINS`, separated by commas. `FRONTEND_URL` should remain the canonical production origin used in email links.

## 4. Verify the deployment

1. Confirm the backend `/health` endpoint returns 200.
2. Open the Vercel site and check the browser console/network panel for successful `/api/v1` and `/socket.io` requests.
3. Register a test account and verify that the email link points to the deployed backend.
4. Log in, open the same document in two browser sessions, and verify that text and image edits synchronize.
5. Refresh the document and check that its content remains intact.

The Socket.IO room state is currently held in one backend process. Start with one backend instance; horizontal scaling needs a shared Socket.IO adapter and coordinated persistence. Vercel hosting of the static client does not make the backend multi-instance.

## Demo account safety

Do not put passwords in JSX, Vite environment variables, or any file shipped to the browser. `VITE_` values and frontend JavaScript are public. Use dedicated demo accounts containing no personal or production data, provision them in the database, and share their credentials with the examiner through a private channel. The login page intentionally does not display or autofill the supplied account passwords.
