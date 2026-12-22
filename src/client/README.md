# CollaborativeDocEditor client

The client is a React single-page application built with Vite. It provides authentication, document navigation, and the Quill editor used for live collaboration. Quill Deltas are bound to a Yjs `Y.Text`, while a custom Socket.IO provider transports Yjs synchronization and updates. Click an image to resize or rotate it, or drag it to another position in the document; those embed changes use the same collaborative update path as text and formatting.

The full high-level/low-level architecture, HTTP and socket request flows, data model, important collaboration concepts, and current limitations are documented in [../../docs/architecture.md](../../docs/architecture.md). For local setup and tests, see the [project README](../../readme.md).

## Client responsibilities

- `src/context/authContext.jsx` restores the JWT-backed user session and exposes auth state.
- `src/context/supplierContext.jsx` owns shared UI state and the Socket.IO client connection.
- `src/pages/main/DocumentHome.jsx` lists, creates, and deletes documents through the REST API.
- `src/pages/main/EditDocument.jsx` loads the document, joins/leaves its socket room, coordinates Yjs and Quill, and displays collaborator presence.
- `src/helpers/YjsProvider.js` implements Yjs sync/update transport over Socket.IO.
- `src/helpers/QuillYjsBinding.js` translates user Quill Deltas to Yjs and applies Yjs changes back to Quill.
- `src/helpers/QuillImageTools.js` and `src/helpers/CollaborativeImage.js` implement collaborative image move/resize/rotation behavior.

## Run locally

Install dependencies and start the development server:

```bash
npm install
npm run dev
```

By default, the client expects the API at `/api/v1` and the Socket.IO server at the current origin. For a separate local backend, create `src/client/.env`:

```env
VITE_APP_BACKEND_URL=http://localhost:8000/api/v1
VITE_APP_SOCKET_URL=http://localhost:8000
```

These Vite variables are public build-time configuration; do not put credentials in them.

Run client checks with:

```bash
npm test
npm run build
npm run lint
```
