# CollaborativeDocEditor

CollaborativeDocEditor is a full-stack rich-text editor for creating and editing documents with other users in real time. The React client uses Quill for editing, Yjs for conflict-free shared document state, and Socket.IO to exchange updates and collaborator presence. Express exposes the HTTP API, while MongoDB stores accounts, document metadata, and the persisted Yjs state.

## What it does

- Register, verify an email address, and sign in with a JWT-backed session.
- Create documents and manage document collaborators.
- Edit text and formatting together in real time.
- Insert images, resize and rotate them, and move them within the document.
- See online collaborators and relay cursor positions.
- Persist collaborative state so documents can be restored after a reload.

## Screenshots

![Document home](https://github.com/user-attachments/assets/adcf343e-4cd4-409e-b194-c9ec7a3be3ac)
![Collaborative editor](https://github.com/user-attachments/assets/808859f8-d3a0-40af-80aa-dff6e978a5c1)
![Email verification](https://github.com/user-attachments/assets/1a759dce-e026-4a16-8f93-13bce44c99e8)

## Architecture at a glance

```mermaid
flowchart LR
    Browser["React + Quill<br/>Yjs document and binding"]
    API["Express REST API<br/>JWT on protected routes"]
    Realtime["Socket.IO<br/>Yjs updates, room presence, cursors"]
    Rooms["Node process<br/>in-memory Yjs room documents"]
    Mongo[("MongoDB<br/>users, metadata, Yjs state")]
    SMTP["SMTP provider<br/>verification email"]

    Browser -->|"HTTP / JSON"| API
    Browser <-->|"Socket.IO events"| Realtime
    Realtime --> Rooms
    Rooms <-->|"debounced / explicit saves"| Mongo
    API <--> Mongo
    API --> SMTP
```

The browser uses HTTP for account and document management, and a persistent Socket.IO connection for live editing. See [docs/architecture.md](docs/architecture.md) for high-level and low-level designs, detailed request flows, data model, event contracts, key concepts, and current system boundaries.

## Technology

| Area | Technology |
| --- | --- |
| Frontend | React, Vite, React Router |
| Rich-text editor | Quill and Quill Delta |
| Collaborative state | Yjs `Y.Doc` / `Y.Text` and Yjs sync protocol |
| Realtime transport | Socket.IO |
| Backend | Node.js, Express |
| Persistence | MongoDB and Mongoose |
| Authentication | bcrypt password hashing and JWT |
| Email | Nodemailer with an SMTP provider |

## Repository layout

| Path | Contents |
| --- | --- |
| `src/server.js` | Express, HTTP and Socket.IO server startup |
| `src/routes/`, `src/controllers/` | REST routes and account/document/realtime logic |
| `src/models/` | User and document MongoDB schemas |
| `src/client/src/pages/` | Authentication, document list and editor screens |
| `src/client/src/context/` | Authentication, shared client state and Socket.IO connection |
| `src/client/src/helpers/` | API helpers, Yjs provider/binding and image editing tools |
| `src/test/` | Backend unit and concurrency tests |
| `src/benchmarks/socket.load.js` | Local Socket.IO multi-client convergence/latency benchmark |
| `docs/architecture.md` | High- and low-level design and request flows |
| `docs/deployment.md` | Single-service deployment instructions |

## Run locally

### Prerequisites

- Node.js and npm
- MongoDB connection string
- SMTP credentials for verification emails

### Install dependencies

```bash
cd src
npm install
cd client
npm install
```

### Configure the backend

Create `src/.env` (the repository includes `src/.env.sample` as a reference):

```env
MONGODB_URI=your_mongodb_connection_string
JWT_SECRET=your_long_random_secret
JWT_EXPIRES_IN=24h
PORT=8000
EMAIL=your_email_address
PASSWORD=your_email_app_password
BACKEND_URL=http://localhost:8000/api/v1
FRONTEND_URL=http://localhost:5173
CLIENT_ORIGINS=http://localhost:5173
```

Generate a signing secret locally with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Keep `.env` files and production credentials out of version control. `JWT_EXPIRES_IN` uses jsonwebtoken duration syntax and defaults to `24h`.

### Configure the client

Create `src/client/.env`:

```env
VITE_APP_BACKEND_URL=http://localhost:8000/api/v1
VITE_APP_SOCKET_URL=http://localhost:8000
```

`VITE_` variables are embedded in the public frontend build; never put secrets or passwords in them.

### Start the app

Run the backend in one terminal:

```bash
cd src
npm run dev
```

Run the Vite client in a second terminal:

```bash
cd src/client
npm run dev
```

Open the URL Vite prints (usually `http://localhost:5173`). Register and verify an account before signing in. The backend `/health` endpoint reports whether MongoDB is connected.

## Tests and build

Run backend tests, including concurrent Yjs update, persistence ordering, and room lifecycle tests:

```bash
npm --prefix src test
```

Run client-side Yjs/Quill binding tests for formatting, images, hydration, and concurrent updates:

```bash
npm --prefix src/client test
```

Build the production frontend bundle that Express serves:

```bash
npm --prefix src run build
```

Run the optional local Socket.IO benchmark:

```bash
npm --prefix src run test:load
```

The benchmark connects 10 local clients and sends 200 edits, then checks convergence, persistence, missing/duplicate edits, and worst-peer latency. Its 100 ms p95 threshold measures localhost transport only; it is not a production latency or capacity guarantee.

## Deployment

Deploy the Express/Socket.IO backend and React frontend together as one persistent Node.js service. The deployment builds the Vite frontend and Express serves the generated files. The live collaboration server needs a persistent connection and process-local room state, so do not deploy it as a Vercel Function. Follow [docs/deployment.md](docs/deployment.md) for the full setup.

## Design and operational notes

- Yjs merges concurrent edits; it is not a last-write-wins text replacement mechanism.
- The server keeps active room documents in memory and serializes persistence writes per room. A single backend instance is assumed; horizontal scaling needs shared room coordination and a Socket.IO adapter.
- MongoDB's `content` field is a plain-text compatibility snapshot. `yjsState` is required to preserve rich-text formatting and image embeds.
- REST document routes validate JWTs, but Socket.IO room events currently do not authenticate the user or authorize access to each document. Review [the architecture document's security and scaling boundaries](docs/architecture.md#current-boundaries-and-follow-up-considerations) before exposing the service to untrusted users.

## Contributing and license

Contributions are welcome; see [contributing.md](contributing.md). This project is licensed under the MIT License; see [LICENSE](LICENSE).
