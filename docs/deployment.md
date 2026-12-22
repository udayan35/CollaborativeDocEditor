# Deploy the full app as one service

The production deployment runs one persistent Node.js web service for the Express API, Socket.IO, and the React single-page app. During the deploy build, Vite creates `src/client/dist`; Express serves those files and falls back to `index.html` for client-side routes. This keeps the browser, API, and collaboration socket on the same origin.

Use a persistent Node.js host such as Render, Railway, or Fly.io. Do not deploy this server as a Vercel Function: Socket.IO collaboration needs a persistent server process.

## 1. Prepare MongoDB

1. Create a MongoDB Atlas cluster (or use another managed MongoDB service).
2. Create a database user with a strong password. Do not reuse a personal account password.
3. Configure Atlas Network Access to allow the service to connect. Prefer the provider's static outbound IPs where available; avoid opening database access broadly unless required by the provider.
4. Copy the application connection string. Replace the username, password, and database name, and URL-encode special characters in the credentials.

## 2. Create the web service

Create a Web Service from the GitHub repository with these settings:

| Setting | Value |
| --- | --- |
| Root directory | `src` |
| Runtime | Node.js |
| Build command | `npm ci && npm run build` |
| Start command | `npm start` |
| Health check path | `/health` |

The root `npm ci` installs backend dependencies. `npm run build` installs the frontend dependencies from `src/client/package-lock.json` and builds the React app into `src/client/dist`. The server serves that build at the service root. The host must keep the build output available when it runs the start command.

## 3. Configure environment variables

Add these variables in the service's environment settings. Do not commit production values in `.env` files.

| Variable | Example / purpose |
| --- | --- |
| `MONGODB_URI` | Atlas connection string for the production database |
| `JWT_SECRET` | A new, randomly generated secret with at least 32 random bytes |
| `JWT_EXPIRES_IN` | `24h` |
| `EMAIL` | SMTP sender email used for verification messages |
| `PASSWORD` | Provider-approved SMTP/app password |
| `BACKEND_URL` | `https://YOUR-APP-HOST/api/v1` (no trailing slash) |
| `FRONTEND_URL` | `https://YOUR-APP-HOST` (no trailing slash) |
| `CLIENT_ORIGINS` | `https://YOUR-APP-HOST` |

`PORT` is supplied by most Node.js hosting providers; the app defaults to port `8080` if it is not supplied. Set `BACKEND_URL` to the app's `/api/v1` URL for email verification links.

For this same-origin setup, do not set `VITE_APP_BACKEND_URL` or `VITE_APP_SOCKET_URL`: the client defaults to `/api/v1` for API requests and the current origin for Socket.IO. If you have previously added either variable to the host, remove it or set it to this same service before rebuilding; Vite embeds `VITE_` values into the frontend at build time.

## 4. Verify the deployment

1. Visit `https://YOUR-APP-HOST/health`. It should return HTTP 200 with `{"status":"ok"}` after MongoDB connects. If it returns 503, check the database URI, Atlas network access, and service logs.
2. Open `https://YOUR-APP-HOST/` and confirm the React app loads.
3. Visit a client route such as `/home` directly and refresh to verify the SPA fallback.
4. Register a test account and verify that the email link points to the deployed app.
5. Log in, open the same document in two browser sessions, and verify that text and image edits synchronize.
6. Refresh the document and check that its content remains intact.

The Socket.IO room state is held in one backend process. Start with one service instance; horizontal scaling needs a shared Socket.IO adapter and coordinated persistence.

## Demo account safety

Do not put passwords in JSX, Vite environment variables, or any file shipped to the browser. `VITE_` values and frontend JavaScript are public. Use dedicated demo accounts containing no personal or production data, provision them in the database, and share their credentials through a private channel. The login page intentionally does not display or autofill supplied account passwords.
