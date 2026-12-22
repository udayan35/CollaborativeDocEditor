import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { afterEach, test } from 'node:test';
import * as Y from 'yjs';
import DocumentModel from '../models/documents.model.js';
import { socketCtrl } from '../controllers/socket.controller.js';

const originalFindById = DocumentModel.findById;
const originalFindByIdAndUpdate = DocumentModel.findByIdAndUpdate;
const originalSignalListeners = {
  SIGINT: process.listeners('SIGINT'),
  SIGTERM: process.listeners('SIGTERM'),
};

afterEach(() => {
  DocumentModel.findById = originalFindById;
  DocumentModel.findByIdAndUpdate = originalFindByIdAndUpdate;

  for (const signal of ['SIGINT', 'SIGTERM']) {
    for (const listener of process.listeners(signal)) {
      if (!originalSignalListeners[signal].includes(listener)) {
        process.removeListener(signal, listener);
      }
    }
  }
});

class FakeSocket extends EventEmitter {
  constructor(id) {
    super();
    this.id = id;
    this.rooms = new Set([id]);
    this.outgoing = [];
  }

  clientEmit(event, ...args) {
    return super.emit(event, ...args);
  }

  emit(event, ...args) {
    this.outgoing.push({ event, args });
    return true;
  }

  join(roomId) {
    this.rooms.add(roomId);
  }

  leave(roomId) {
    this.rooms.delete(roomId);
  }

  to(roomId) {
    return {
      emit: (event, data) => {
        for (const socket of this.io.sockets) {
          if (socket !== this && socket.rooms.has(roomId)) {
            socket.outgoing.push({ event, roomId, data });
          }
        }
      },
    };
  }
}

class FakeIO extends EventEmitter {
  constructor() {
    super();
    this.outgoing = [];
    this.sockets = new Set();
  }

  to(roomId) {
    return {
      emit: (event, data) => {
        this.outgoing.push({ event, roomId, data });
      },
    };
  }

  connect(socket) {
    socket.io = this;
    this.sockets.add(socket);
    this.listeners('connection')[0](socket);
  }
}

const emitWithAck = (socket, event, data) => new Promise((resolve) => {
  socket.clientEmit(event, data, resolve);
});

const createServer = (document, persist = async (_id, update) => Object.assign(document, update)) => {
  DocumentModel.findById = async () => document;
  DocumentModel.findByIdAndUpdate = persist;

  const io = new FakeIO();
  socketCtrl(io);
  return io;
};

test('merges concurrent Yjs updates from separate room members', async () => {
  const seed = new Y.Doc();
  seed.getText('shared-text').insert(0, 'start');
  const document = { yjsState: Buffer.from(Y.encodeStateAsUpdate(seed)) };
  const io = createServer(document);
  const firstSocket = new FakeSocket('first');
  const secondSocket = new FakeSocket('second');
  io.connect(firstSocket);
  io.connect(secondSocket);

  await Promise.all([
    emitWithAck(firstSocket, 'joinRoom', { roomId: 'doc-1', username: 'First' }),
    emitWithAck(secondSocket, 'joinRoom', { roomId: 'doc-1', username: 'Second' }),
  ]);

  const firstPeer = new Y.Doc();
  const secondPeer = new Y.Doc();
  Y.applyUpdate(firstPeer, Y.encodeStateAsUpdate(seed));
  Y.applyUpdate(secondPeer, Y.encodeStateAsUpdate(seed));
  firstPeer.getText('shared-text').insert(5, ' A');
  secondPeer.getText('shared-text').insert(5, ' B');

  const updates = await Promise.all([
    emitWithAck(firstSocket, 'send-update', {
      roomId: 'doc-1',
      update: Array.from(Y.encodeStateAsUpdate(firstPeer)),
    }),
    emitWithAck(secondSocket, 'send-update', {
      roomId: 'doc-1',
      update: Array.from(Y.encodeStateAsUpdate(secondPeer)),
    }),
  ]);

  assert.deepEqual(updates, [null, null]);
  assert.equal(firstSocket.outgoing.filter(({ event }) => event === 'receive-update').length, 1);
  assert.equal(secondSocket.outgoing.filter(({ event }) => event === 'receive-update').length, 1);

  await emitWithAck(firstSocket, 'leaveRoom', { roomId: 'doc-1', username: 'First' });
  await emitWithAck(secondSocket, 'leaveRoom', { roomId: 'doc-1', username: 'Second' });

  const persistedDoc = new Y.Doc();
  Y.applyUpdate(persistedDoc, document.yjsState);
  const mergedText = persistedDoc.getText('shared-text').toString();
  assert.match(mergedText, /start/);
  assert.match(mergedText, / A/);
  assert.match(mergedText, / B/);

  seed.destroy();
  firstPeer.destroy();
  secondPeer.destroy();
  persistedDoc.destroy();
});

test('keeps a room alive when a user rejoins during last-user persistence', async () => {
  const seed = new Y.Doc();
  const document = { yjsState: Buffer.from(Y.encodeStateAsUpdate(seed)) };
  let firstWrite = true;
  let releaseFirstWrite;
  let notifyWriteStarted;
  const firstWriteBlocked = new Promise((resolve) => {
    releaseFirstWrite = resolve;
  });
  const writeStarted = new Promise((resolve) => {
    notifyWriteStarted = resolve;
  });
  const persist = async (_id, update) => {
    if (firstWrite) {
      firstWrite = false;
      notifyWriteStarted();
      await firstWriteBlocked;
    }
    Object.assign(document, update);
  };
  const io = createServer(document, persist);
  const firstSocket = new FakeSocket('first');
  io.connect(firstSocket);
  await emitWithAck(firstSocket, 'joinRoom', { roomId: 'doc-2', username: 'First' });

  const leaveResult = emitWithAck(firstSocket, 'leaveRoom', {
    roomId: 'doc-2',
    username: 'First',
  });
  await writeStarted;

  const secondSocket = new FakeSocket('second');
  io.connect(secondSocket);
  await emitWithAck(secondSocket, 'joinRoom', { roomId: 'doc-2', username: 'Second' });

  const peer = new Y.Doc();
  peer.getText('shared-text').insert(0, 'rejoined edit');
  const updateResult = await emitWithAck(secondSocket, 'send-update', {
    roomId: 'doc-2',
    update: Array.from(Y.encodeStateAsUpdate(peer)),
  });

  releaseFirstWrite();
  await leaveResult;

  assert.equal(updateResult, null);
  await emitWithAck(secondSocket, 'leaveRoom', { roomId: 'doc-2', username: 'Second' });
  const persistedDoc = new Y.Doc();
  Y.applyUpdate(persistedDoc, document.yjsState);
  assert.equal(persistedDoc.getText('shared-text').toString(), 'rejoined edit');

  seed.destroy();
  peer.destroy();
  persistedDoc.destroy();
});

test('saves canonical Yjs text instead of a stale client snapshot', async () => {
  const seed = new Y.Doc();
  seed.getText('shared-text').insert(0, 'current');
  const document = { yjsState: Buffer.from(Y.encodeStateAsUpdate(seed)) };
  const io = createServer(document);
  const socket = new FakeSocket('writer');
  io.connect(socket);
  await emitWithAck(socket, 'joinRoom', { roomId: 'doc-3', username: 'Writer' });

  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(seed));
  peer.getText('shared-text').insert(peer.getText('shared-text').length, ' edit');
  await emitWithAck(socket, 'send-update', {
    roomId: 'doc-3',
    update: Array.from(Y.encodeStateAsUpdate(peer)),
  });
  const saveError = await emitWithAck(socket, 'save-doc', {
    docId: 'doc-3',
    data: 'stale client content',
  });

  assert.equal(saveError, null);
  assert.equal(document.content, 'current edit');
  await emitWithAck(socket, 'leaveRoom', { roomId: 'doc-3', username: 'Writer' });

  seed.destroy();
  peer.destroy();
});

test('serializes overlapping saves so the newest collaborative state wins', async () => {
  const seed = new Y.Doc();
  seed.getText('shared-text').insert(0, 'start');
  const document = { yjsState: Buffer.from(Y.encodeStateAsUpdate(seed)) };
  let writeCount = 0;
  let releaseFirstWrite;
  let notifyFirstWriteStarted;
  const firstWriteBlocked = new Promise((resolve) => {
    releaseFirstWrite = resolve;
  });
  const firstWriteStarted = new Promise((resolve) => {
    notifyFirstWriteStarted = resolve;
  });
  const persist = async (_id, update) => {
    writeCount += 1;
    if (writeCount === 1) {
      notifyFirstWriteStarted();
      await firstWriteBlocked;
    }
    Object.assign(document, update);
  };
  const io = createServer(document, persist);
  const socket = new FakeSocket('writer');
  io.connect(socket);
  await emitWithAck(socket, 'joinRoom', { roomId: 'doc-4', username: 'Writer' });

  const peer = new Y.Doc();
  Y.applyUpdate(peer, Y.encodeStateAsUpdate(seed));
  const text = peer.getText('shared-text');
  text.insert(text.length, ' one');
  await emitWithAck(socket, 'send-update', {
    roomId: 'doc-4',
    update: Array.from(Y.encodeStateAsUpdate(peer)),
  });
  const firstSave = emitWithAck(socket, 'save-doc', {
    docId: 'doc-4',
    data: text.toString(),
  });
  await firstWriteStarted;

  text.insert(text.length, ' two');
  await emitWithAck(socket, 'send-update', {
    roomId: 'doc-4',
    update: Array.from(Y.encodeStateAsUpdate(peer)),
  });
  const secondSave = emitWithAck(socket, 'save-doc', {
    docId: 'doc-4',
    data: text.toString(),
  });
  assert.equal(writeCount, 1);

  releaseFirstWrite();
  assert.deepEqual(await Promise.all([firstSave, secondSave]), [null, null]);
  assert.equal(document.content, 'start one two');

  const persistedDoc = new Y.Doc();
  Y.applyUpdate(persistedDoc, document.yjsState);
  assert.equal(persistedDoc.getText('shared-text').toString(), 'start one two');
  await emitWithAck(socket, 'leaveRoom', { roomId: 'doc-4', username: 'Writer' });

  seed.destroy();
  peer.destroy();
  persistedDoc.destroy();
});
