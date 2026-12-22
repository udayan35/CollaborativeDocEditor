# CollaborativeDocEditor architecture

This document describes the system as it is implemented today. It covers the browser application, HTTP API, Socket.IO collaboration path, Yjs state, persistence, and deployment boundaries.

## 1. System overview

The application is a MERN-style web system. The React client uses Express HTTP endpoints for account and document management, and a Socket.IO connection for live editing and presence. MongoDB stores users, document metadata, the latest Yjs state, and a text snapshot.

### High-level design

The client has two independent communication paths:

1. **HTTP / JSON** handles registration, email verification, login, user-session restoration, document metadata, and collaborator management.
2. **Socket.IO** carries Yjs synchronization and updates, online-user presence, cursor relays, and editor save requests.

The REST API and realtime server share one Node.js process and MongoDB connection. Active collaborative documents are loaded into process-local Yjs rooms; MongoDB is the durable store, not the live fan-out mechanism.

```mermaid
flowchart LR
    Person["Owner or collaborator"] --> SPA

    subgraph Browser["Browser"]
        SPA["React SPA"]
        Auth["AuthProvider<br/>JWT and auth state"]
        UI["DocumentHome / EditDocument"]
        Editor["Quill editor"]
        Binding["QuillYjsBinding"]
        ClientDoc["Y.Doc and Y.Text"]
        Provider["SocketIOProvider"]
        SocketClient["Socket.IO client"]
        SPA --> Auth
        SPA --> UI
        UI --> Editor
        Editor <--> Binding
        Binding <--> ClientDoc
        ClientDoc <--> Provider
        Provider <--> SocketClient
    end

    subgraph Node["Node.js server"]
        Express["Express app"]
        AuthRoutes["User routes and JWT middleware"]
        DocRoutes["Document routes and controllers"]
        SocketServer["Socket.IO server"]
        SocketController["socketCtrl"]
        Rooms["In-memory room map<br/>one Y.Doc per active document"]
        Express --> AuthRoutes
        Express --> DocRoutes
        SocketServer --> SocketController
        SocketController --> Rooms
    end

    DB[("MongoDB<br/>User and DocumentModel")]
    Mail["SMTP email provider"]

    SPA <-->|HTTP REST / JSON| Express
    SocketClient <-->|Socket.IO events / Yjs updates| SocketServer
    AuthRoutes --> DB
    DocRoutes --> DB
    Rooms -->|debounced Yjs state and text snapshot| DB
    AuthRoutes -->|verification email| Mail
```

### Main responsibilities

| Component | Responsibility | Main implementation |
| --- | --- | --- |
| React SPA | Routing, login/register, document list, editor UI | `src/client/src/App.jsx`, `src/client/src/pages/` |
| Auth context | Restores and exposes the JWT-backed user session | `src/client/src/context/authContext.jsx` |
| Supplier context | Owns the shared Socket.IO client and editor/document state | `src/client/src/context/supplierContext.jsx` |
| Quill binding | Translates Quill Delta changes, formatting, and embeds to/from a Yjs `Y.Text` | `src/client/src/helpers/QuillYjsBinding.js` |
| Image tools | Resizes, rotates, and drag-repositions image embeds using Quill Delta operations | `src/client/src/helpers/QuillImageTools.js`, `src/client/src/helpers/CollaborativeImage.js` |
| Yjs provider | Sync protocol and update transport over Socket.IO | `src/client/src/helpers/YjsProvider.js` |
| Express | Serves REST routes and, when built, the client bundle | `src/server.js` |
| Document controller | CRUD, collaborator operations, and document reads/writes | `src/controllers/doc.controller.js` |
| Socket controller | Room lifecycle, live updates, presence, and persistence | `src/controllers/socket.controller.js` |
| Mongoose models | MongoDB document and user schemas | `src/models/` |

## 2. Low-level collaboration components

Each active editor has a client-side Yjs document. Each active document room on the server has a separate Yjs document. Quill edits become Yjs updates; the server applies each update to its room document and broadcasts it to the other room members.

```mermaid
flowchart TB
    subgraph ClientA["Collaborator A - browser"]
        QA["Quill"]
        BA["QuillYjsBinding"]
        YA["Y.Doc / Y.Text"]
        PA["SocketIOProvider"]
        QA <-->|Quill text-change / updateContents| BA
        BA <-->|Y.Text observe / transact| YA
        YA <-->|Yjs update event| PA
    end

    subgraph Server["Node.js process"]
        IO["Socket.IO"]
        CTRL["socket.controller.js"]
        ROOM["rooms Map"]
        DOC["Room Y.Doc"]
        TIMER["1-second debounced save"]
        QUEUE["Per-room persistence promise queue"]
        IO <--> CTRL
        CTRL <--> ROOM
        ROOM <--> DOC
        DOC --> TIMER
        TIMER --> QUEUE
    end

    subgraph ClientB["Collaborator B - browser"]
        PB["SocketIOProvider"]
        YB["Y.Doc / Y.Text"]
        BB["QuillYjsBinding"]
        QB["Quill"]
        PB <-->|Yjs update event| YB
        YB <-->|Y.Text observe / transact| BB
        BB <-->|Quill text-change / updateContents| QB
    end

    PA -->|"send-update (Yjs update)"| IO
    IO -->|"applyUpdate(room.doc)"| DOC
    DOC -->|"socket.to(room).emit(receive-update)"| IO
    IO -->|"receive-update (Yjs update)"| PB
    QUEUE -->|"encoded Yjs state, state vector,<br/>and optional text snapshot"| DB[("MongoDB DocumentModel")]
```

Yjs merges concurrent operations using its CRDT update model. The server does not decide which collaborator's edit wins by replacing a shared text value: it applies updates to the room's `Y.Doc`. Room persistence is serialized so overlapping database writes cannot leave an older snapshot as the final stored state.

### Important concepts

- **Quill Delta:** Quill describes editor content and edits as operations (`insert`, `retain`, and `delete`) with optional attributes. Inline formatting and image embeds are part of the Delta, not plain text.
- **Yjs `Y.Doc`:** A shared document container whose updates can be merged in any arrival order. The client and server each maintain a Yjs document for an open editor/room.
- **Yjs `Y.Text`:** The `shared-text` collaborative type used by the Quill binding. `Y.Text.applyDelta` transfers Quill operations, including formatting attributes and embeds.
- **CRDT update:** A compact binary change that can be applied repeatedly and merged with other updates. This is what the client sends over `send-update`; the server applies it to its room document and relays it to peers.
- **Yjs sync protocol:** Exchanges missing document state when a client joins. It is separate from application presence events and from periodic persistence.
- **State vector:** A compact summary of which Yjs operations a document contains. The current backend stores one next to the encoded state, but persists a full encoded state and does not currently use the stored vector for incremental MongoDB writes.
- **Room:** An in-memory server-side `Y.Doc` plus an online-user map, one per active document ID. Rooms are local to one Node.js process.
- **Snapshot:** The MongoDB `content` field and `load-document` event carry a legacy/plain-text bootstrap copy. The encoded `yjsState` is authoritative for preserving collaborative rich-text formatting and image embeds.
- **Binding loop prevention:** The Quill/Yjs binding observes editor changes and Yjs transactions in both directions. It marks remote/programmatic changes so they are not emitted again as new user edits.
- **Awareness vs. presence:** This code relays online names and cursor ranges through custom Socket.IO events. Although Awareness objects are instantiated, Yjs Awareness state is not currently transmitted by the provider.

Image width and rotation are embed attributes. Image movement is represented as a delete followed by an insert of the same image embed, preserving its attributes; these operations then follow the ordinary Quill-to-Yjs update path.

## 3. Data model

The model fields below reflect the current Mongoose schemas. References are ObjectIds.

```mermaid
erDiagram
    USER {
        ObjectId _id PK
        String username UK
        String email UK
        String password "bcrypt hash"
        Boolean isVerified
        String verificationToken
        Date createdAt
        Date updatedAt
    }

    DOCUMENT {
        ObjectId _id PK
        String title UK
        Mixed content "text snapshot / legacy content"
        Buffer yjsState "encoded Y.Doc update"
        Buffer yjsStateVector
        ObjectId owner FK
        ObjectId[] collaborators FK
        Boolean isPublic
        Date createdAt
        Date updatedAt
    }

    USER ||--o{ DOCUMENT : owns
    USER }o--o{ DOCUMENT : collaborates_on
```

- A document has one owner and a list of collaborator references.
- Document titles are unique in the current schema. The controller also limits an owner to three documents.
- `yjsState` is the persisted Yjs update used to rebuild a room after it is created.
- `yjsStateVector` is stored alongside that update for synchronization metadata.
- `content` is a plain-text snapshot used by the initial document-loading and compatibility paths. While a room is active, `save-doc` derives that snapshot from the server's `shared-text` Yjs type rather than trusting a possibly stale client snapshot. Rich-text attributes and embeds are retained in `yjsState`; they are not represented in this plain-text snapshot.

## 4. Authentication and document-management flow

```mermaid
sequenceDiagram
    actor User
    participant Client as React client
    participant API as Express API
    participant Auth as Auth controller
    participant DB as MongoDB
    participant Email as SMTP provider

    User->>Client: Submit registration
    Client->>API: POST /api/v1/users/register
    API->>Auth: register(username, email, password)
    Auth->>DB: Check email and username
    Auth->>Auth: bcrypt hash password and create verification token
    Auth->>Email: Send verification link
    Auth->>DB: Create unverified user
    API-->>Client: Registration result
    User->>Email: Open verification link
    Email->>API: GET /api/v1/users/verifyemail/:tokenId
    API->>DB: Set isVerified and clear verificationToken
    User->>Client: Submit login
    Client->>API: POST /api/v1/users/login
    API->>DB: Find user and compare password hash
    API-->>Client: User and signed JWT
    Client->>Client: Keep auth state and local persisted credentials
```

Protected REST endpoints use `validateToken` to verify the bearer JWT and attach the decoded user to the request. The document list query returns documents owned by the user or listing the user as a collaborator. Document creation, update, delete, and collaborator management are handled by the document controller.

### Document list and editor-open request flow

```mermaid
sequenceDiagram
    actor User
    participant Client as React client
    participant API as Express REST API
    participant Auth as JWT middleware
    participant Docs as Document controller
    participant DB as MongoDB
    participant Socket as Socket.IO server
    participant Room as In-memory Yjs room

    User->>Client: Open document home
    Client->>API: GET /api/v1/documents + Bearer JWT
    API->>Auth: Verify JWT and attach req.user
    Auth->>Docs: Continue request
    Docs->>DB: Find owned or collaborated documents
    DB-->>Client: Document metadata JSON
    User->>Client: Select a document
    Client->>API: GET /api/v1/documents/:documentId + Bearer JWT
    API->>Auth: Verify JWT
    Auth->>Docs: Continue request
    Docs->>DB: Find document and populate user names
    DB-->>Client: Document metadata/content
    Client->>Socket: joinRoom(roomId, username)
    Socket->>Room: Create room if needed; load yjsState from MongoDB
    Room-->>Client: join acknowledgement and room presence
    Client->>Socket: sync (Yjs SyncStep1)
    Socket->>Room: Read sync message against room Y.Doc
    Room-->>Client: Missing Yjs state / sync response
    Client->>Socket: get-doc(docId)
    Socket->>DB: Read legacy content snapshot
    DB-->>Client: load-document(content, hasYjsState)
    Note over Client,Room: Client hydrates the snapshot only after Yjs sync and only if shared-text is empty.
```

The routes require a valid JWT, but the current `getSingleUserDocument` controller does not check whether the authenticated user owns or collaborates on the requested document. Treat document-level authorization as an incomplete boundary (see section 8).

## 5. Live editing and persistence sequence

```mermaid
sequenceDiagram
    actor A as Collaborator A
    actor B as Collaborator B
    participant QA as A: Quill / Yjs
    participant SA as A: Socket.IO client
    participant Server as Socket.IO server
    participant Room as Room Y.Doc
    participant SB as B: Socket.IO client
    participant QB as B: Quill / Yjs
    participant DB as MongoDB

    A->>SA: joinRoom(roomId, username)
    SA->>Server: joinRoom
    Server->>DB: Load document Yjs state
    DB-->>Server: yjsState
    Server->>Room: applyUpdate(yjsState)
    Server-->>SA: join acknowledgement
    SA->>Server: sync (Yjs SyncStep1)
    Server->>Room: readSyncMessage
    Server-->>SA: sync response
    SA->>Server: get-doc(docId)
    Server->>DB: Read text snapshot
    DB-->>Server: content
    Server-->>SA: load-document(content)
    Note over SA,QA: Client waits for Yjs sync; snapshot is only a fallback when no Yjs state exists and shared-text is empty.

    par A edits
        A->>QA: Type text
        QA->>QA: QuillYjsBinding applies change to Y.Text
        QA->>SA: Y.Doc update
        SA->>Server: send-update(roomId, update)
        Server->>Room: Y.applyUpdate
        Server-->>SB: receive-update(update)
        SB->>QB: Apply update to client Y.Doc and Quill
    and B edits concurrently
        B->>QB: Type text
        QB->>QB: QuillYjsBinding applies change to Y.Text
        QB->>SB: Y.Doc update
        SB->>Server: send-update(roomId, update)
        Server->>Room: Y.applyUpdate
        Server-->>SA: receive-update(update)
        SA->>QA: Apply update to client Y.Doc and Quill
    end

    Server->>Server: Debounce room save for 1 second
    Server->>DB: Persist encoded Yjs state and state vector
    A->>SA: save-doc(docId, data)
    SA->>Server: save-doc
    Server->>Room: Read canonical shared-text
    Server->>DB: Persist Yjs state and canonical text snapshot
    DB-->>Server: Save complete
    Server-->>SA: Acknowledge save
```

### Room lifecycle

1. The first `joinRoom` for a document creates an in-memory room and loads `yjsState` from MongoDB.
2. Additional users share the same room and server-side `Y.Doc`.
3. Each room tracks online users in a `Map`; `someoneJoined` and `someoneLeft` carry the current room users.
4. `send-update` applies the incoming update, schedules a debounced save, and broadcasts to other room members.
5. On explicit leave or socket disconnect, the user is removed. When the room becomes empty, the server persists it and releases its Yjs resources. If another user has joined while persistence is pending, cleanup leaves the active room intact.
6. SIGINT/SIGTERM handling attempts to persist all current rooms before closing Socket.IO and exiting.

Cursor positions use a separate `send-cursor` / `receive-cursor` relay. The current editor does not use Yjs Awareness messages for cursor transport; room presence is maintained separately from cursor positions.

## 6. API and socket contracts

### HTTP API

The API base path is `/api/v1`. `Authorization: Bearer <JWT>` is required on protected routes.

| Method | Path | Purpose | Auth |
| --- | --- | --- | --- |
| POST | `/users/register` | Register and send a verification email | No |
| GET | `/users/verifyemail/:tokenId` | Verify an account | No |
| POST | `/users/resend-verification` | Resend verification email for an unverified account | No |
| POST | `/users/login` | Verify credentials and issue a JWT | No |
| GET | `/users/me` | Return the authenticated user | Yes |
| GET | `/documents` | List owned and collaborated documents | Yes |
| POST | `/documents` | Create a document | Yes |
| GET | `/documents/:documentId` | Read a document | Yes |
| PATCH | `/documents/:documentId` | Update document content | Yes |
| DELETE | `/documents/:documentId` | Delete a document | Yes |
| PATCH | `/documents/add-collaborator/:documentId` | Add a collaborator by email | Yes |
| GET | `/documents/get-all-collaborators/:documentId` | List collaborators | Yes |

### Socket.IO events

| Direction | Event | Purpose |
| --- | --- | --- |
| Client to server | `joinRoom` | Join a document room and load its Yjs state |
| Client to server | `leaveRoom` | Leave a room and trigger last-user cleanup |
| Client to server | `sync` | Exchange Yjs sync-protocol messages |
| Client to server | `send-update` | Apply a Yjs update and broadcast it to peers |
| Client to server | `get-doc` | Request the stored text snapshot |
| Client to server | `save-doc` | Persist the active room state and text snapshot |
| Client to server | `send-cursor` | Relay a cursor range |
| Server to client | `sync` | Respond to Yjs sync-protocol messages |
| Server to client | `receive-update` | Deliver a peer's Yjs update |
| Server to client | `load-document` | Deliver the text snapshot for initial fallback |
| Server to client | `someoneJoined` / `someoneLeft` | Update online collaborator list |
| Server to client | `receive-cursor` | Deliver a peer's cursor range |

Room-level update persistence is debounced by one second and serialized per room. A `save-doc` request also persists the current room state immediately and stores text from the server-side Yjs document.

There are three persistence triggers in the current implementation:

1. **Debounced update save:** Each accepted Yjs update resets a one-second timer for that room. Once edits pause for that interval, the backend writes encoded Yjs state and its state vector to MongoDB.
2. **Explicit editor save:** The editor sends `save-doc` after modifications (periodically and when navigating back). If the room is active, the server persists its current Yjs state and derives `content` from canonical server-side `shared-text`; otherwise, it updates only the snapshot field.
3. **Room cleanup / process shutdown:** When the final participant leaves, or on SIGINT/SIGTERM, the backend attempts a final state write. Empty rooms are then destroyed and removed from the process-local map.

The document UI currently checks for modified content on a 30-second interval and also requests a save when leaving the editor. The debounce timer is independent and protects Yjs updates even if an explicit editor save is delayed.

The optional `npm --prefix src run test:load` benchmark connects 10 real local Socket.IO clients, dispatches 200 Yjs edits, checks that all clients and the persisted state converge with no missing or duplicated edits, and reports the p95/max worst-peer delivery latency. Its 100 ms p95 threshold applies to localhost test runs, not to production deployment capacity.

The benchmark generates edits from each client's Yjs document and sends them in a burst. It is useful for detecting missed updates and room fan-out/convergence regressions; it does not simulate Internet latency, browser rendering, a production database, or multiple server instances.

## 7. Configuration and runtime

The backend runs from `src/server.js`, defaults to port `8080`, and loads `src/.env`. The frontend runs from `src/client` and reads Vite environment variables at build/runtime.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `MONGODB_URI` | Backend | MongoDB connection string |
| `JWT_SECRET` | Backend | Signs and verifies bearer tokens |
| `PORT` | Backend | HTTP and Socket.IO listener port; defaults to `8080` |
| `EMAIL`, `PASSWORD` | Backend | SMTP credentials for verification mail |
| `BACKEND_URL`, `FRONTEND_URL` | Backend/email helpers | Links and endpoint URLs used by email configuration |
| `VITE_APP_BACKEND_URL` | Client | API base URL; defaults to `/api/v1` |
| `VITE_APP_SOCKET_URL` | Client | Socket.IO URL; defaults to the current origin |

When `src/client/dist` exists, Express serves the built client alongside the API. In development, Vite and the backend are started separately.

## 8. Current boundaries and follow-up considerations

- **Single-process room state:** Active Yjs documents live in a process-local `Map`. Multiple backend replicas would need a shared Socket.IO adapter and a strategy for coordinating room state and persistence.
- **Socket authorization:** The current Socket.IO connection does not install JWT authentication middleware. Room and cursor event handlers accept client-supplied document IDs and usernames. Production deployments should authenticate sockets and authorize each room operation against document ownership/collaborators.
- **REST authorization consistency:** Some document handlers enforce ownership while others only require a valid JWT. Apply a consistent document-level access check before exposing the API to untrusted clients.
- **Rich-text representation:** The Quill binding stores inline formats and embeds as Y.Text Delta attributes/content. The separate MongoDB `content` snapshot is plain text, so Yjs state must be retained for formatting and images.
- **Image editing:** Image width and rotation are Quill embed formats in the Yjs Delta. Dragging moves the embed with a delete/insert Delta while preserving the embed's attributes.
- **Snapshot and legacy paths:** `content` is a compatibility/bootstrap text snapshot alongside the authoritative Yjs state used for active collaboration. Keep both write paths coordinated when changing persistence behavior.
- **REST content updates:** `PATCH /documents/:documentId` writes `content` directly and does not update `yjsState`. Avoid using this path as a concurrent editor write; active sessions should persist through the Yjs socket room.
- **Presence vs. awareness:** Online user lists and cursor relay are implemented independently. Yjs Awareness is instantiated, but the current provider does not send awareness updates.
- **Verification resend throttle:** Resends are limited to one message per account per minute. The endpoint returns the same success response for unknown and verified addresses to reduce account enumeration.
- **Document creation quota:** The three-document limit is checked in application code. If strict enforcement under simultaneous create requests is required, use a database-level design that makes the limit atomic.
- **Persistence failure on room cleanup:** Cleanup logs a failed final write but still destroys the in-memory Yjs document. A durable retry or recovery strategy would reduce data-loss risk during database outages.

## 9. Related code

- Backend entrypoint: [src/server.js](../src/server.js)
- REST document routes: [src/routes/document.routes.js](../src/routes/document.routes.js)
- Document controller: [src/controllers/doc.controller.js](../src/controllers/doc.controller.js)
- Socket controller: [src/controllers/socket.controller.js](../src/controllers/socket.controller.js)
- Document schema: [src/models/documents.model.js](../src/models/documents.model.js)
- Client editor flow: [src/client/src/pages/main/EditDocument.jsx](../src/client/src/pages/main/EditDocument.jsx)
- Yjs provider: [src/client/src/helpers/YjsProvider.js](../src/client/src/helpers/YjsProvider.js)
- Quill binding: [src/client/src/helpers/QuillYjsBinding.js](../src/client/src/helpers/QuillYjsBinding.js)
