import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { afterEach, test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { Server } from 'socket.io';
import { io as createSocketClient } from 'socket.io-client';
import * as Y from 'yjs';
import DocumentModel from '../models/documents.model.js';
import { socketCtrl } from '../controllers/socket.controller.js';

const CLIENT_COUNT = 10;
const EDIT_COUNT = 200;
const LATENCY_P95_LIMIT_MS = 100;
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

const emitWithAck = (socket, event, data) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error(`${event} acknowledgement timed out`)), 5000);
  socket.emit(event, data, (error) => {
    clearTimeout(timeout);
    if (error) {
      reject(new Error(String(error)));
      return;
    }
    resolve();
  });
});

const percentile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
};

test('10 collaborators converge after 200 concurrent edits with p95 sync under 100 ms', {
  timeout: 30_000,
}, async (t) => {
  const seed = new Y.Doc();
  seed.getText('shared-text').insert(0, 'baseline ');
  const storedDocument = { yjsState: Buffer.from(Y.encodeStateAsUpdate(seed)) };
  DocumentModel.findById = async () => storedDocument;
  DocumentModel.findByIdAndUpdate = async (_id, update) => Object.assign(storedDocument, update);

  const httpServer = createServer();
  const ioServer = new Server(httpServer, {
    pingTimeout: 60_000,
    cors: { origin: '*' },
  });
  const clients = [];
  const clientDocs = [];
  const measurementsByUpdate = new Map();
  let totalPeerReceipts = 0;
  let resolveAllReceipts;
  let rejectReceiptTimeout;
  let receiptTimeout;

  const allReceiptsArrived = new Promise((resolve, reject) => {
    resolveAllReceipts = resolve;
    rejectReceiptTimeout = reject;
  });

  socketCtrl(ioServer);

  try {
    await new Promise((resolve, reject) => {
      httpServer.once('error', reject);
      httpServer.listen(0, '127.0.0.1', resolve);
    });

    const address = httpServer.address();
    assert.ok(address && typeof address !== 'string');
    const serverUrl = `http://127.0.0.1:${address.port}`;

    for (let clientIndex = 0; clientIndex < CLIENT_COUNT; clientIndex += 1) {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, storedDocument.yjsState);
      clientDocs.push(doc);

      const socket = createSocketClient(serverUrl, {
        reconnection: false,
        timeout: 5000,
      });
      clients.push(socket);

      socket.on('receive-update', ({ update }) => {
        const updateBytes = Uint8Array.from(update);
        const updateKey = Buffer.from(updateBytes).toString('base64');
        const measurement = measurementsByUpdate.get(updateKey);
        if (!measurement) return;

        Y.applyUpdate(doc, updateBytes, socket);
        if (measurement.senderIndex === clientIndex || measurement.receivedBy.has(clientIndex)) return;

        measurement.receivedBy.add(clientIndex);
        measurement.peerLatencies.push(performance.now() - measurement.sentAt);
        totalPeerReceipts += 1;
        if (totalPeerReceipts === EDIT_COUNT * (CLIENT_COUNT - 1)) {
          resolveAllReceipts();
        }
      });
    }

    await Promise.all(clients.map((socket) => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Socket connection timed out')), 5000);
      socket.once('connect', () => {
        clearTimeout(timeout);
        resolve();
      });
      socket.once('connect_error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
    })));

    await Promise.all(clients.map((socket, clientIndex) => emitWithAck(socket, 'joinRoom', {
      roomId: 'load-test-document',
      username: `Load test user ${clientIndex + 1}`,
    })));

    const operations = [];
    for (let editIndex = 0; editIndex < EDIT_COUNT; editIndex += 1) {
      const senderIndex = editIndex % CLIENT_COUNT;
      const doc = clientDocs[senderIndex];
      const stateVectorBeforeEdit = Y.encodeStateVector(doc);
      const token = `edit-${String(editIndex).padStart(3, '0')}`;
      doc.getText('shared-text').insert(0, token);
      const update = Y.encodeStateAsUpdate(doc, stateVectorBeforeEdit);
      const updateKey = Buffer.from(update).toString('base64');
      const measurement = {
        senderIndex,
        sentAt: 0,
        receivedBy: new Set(),
        peerLatencies: [],
      };
      measurementsByUpdate.set(updateKey, measurement);
      operations.push({ senderIndex, update, measurement });
    }

    receiptTimeout = setTimeout(() => {
      rejectReceiptTimeout(new Error(
        `Received ${totalPeerReceipts}/${EDIT_COUNT * (CLIENT_COUNT - 1)} peer updates`
      ));
    }, 15_000);

    const acknowledgements = operations.map(({ senderIndex, update, measurement }) => {
      measurement.sentAt = performance.now();
      return emitWithAck(clients[senderIndex], 'send-update', {
        roomId: 'load-test-document',
        update: Array.from(update),
      });
    });

    await Promise.all(acknowledgements);
    await allReceiptsArrived;
    clearTimeout(receiptTimeout);
    receiptTimeout = null;

    assert.equal(totalPeerReceipts, EDIT_COUNT * (CLIENT_COUNT - 1));
    assert.equal(measurementsByUpdate.size, EDIT_COUNT);

    const finalTexts = clientDocs.map((doc) => doc.getText('shared-text').toString());
    assert.equal(new Set(finalTexts).size, 1, 'all collaborator documents should converge');
    for (let editIndex = 0; editIndex < EDIT_COUNT; editIndex += 1) {
      const token = `edit-${String(editIndex).padStart(3, '0')}`;
      assert.ok(finalTexts[0].includes(token), `missing edit ${token}`);
      assert.equal(finalTexts[0].split(token).length - 1, 1, `duplicate edit ${token}`);
    }

    const worstPeerLatencyPerEdit = [...measurementsByUpdate.values()].map((measurement) => {
      assert.equal(measurement.peerLatencies.length, CLIENT_COUNT - 1);
      return Math.max(...measurement.peerLatencies);
    });
    const p50LatencyMs = percentile(worstPeerLatencyPerEdit, 0.50);
    const p95LatencyMs = percentile(worstPeerLatencyPerEdit, 0.95);
    const maximumLatencyMs = Math.max(...worstPeerLatencyPerEdit);

    await Promise.all(clients.map((socket) => emitWithAck(socket, 'leaveRoom', {
      roomId: 'load-test-document',
      username: 'load test',
    })));

    const persistedDoc = new Y.Doc();
    Y.applyUpdate(persistedDoc, storedDocument.yjsState);
    assert.equal(
      persistedDoc.getText('shared-text').toString(),
      finalTexts[0],
      'persisted document should match all converged clients'
    );
    persistedDoc.destroy();

    t.diagnostic(
      `${CLIENT_COUNT} clients, ${EDIT_COUNT} edits, 0 missing/duplicate edits, ` +
      `0 divergent documents; worst-peer latency p50=${p50LatencyMs.toFixed(2)} ms, ` +
      `p95=${p95LatencyMs.toFixed(2)} ms, ` +
      `max=${maximumLatencyMs.toFixed(2)} ms`
    );
    assert.ok(
      p95LatencyMs < LATENCY_P95_LIMIT_MS,
      `p95 worst-peer sync latency ${p95LatencyMs.toFixed(2)} ms must be under ` +
      `${LATENCY_P95_LIMIT_MS} ms`
    );
  } finally {
    if (receiptTimeout) clearTimeout(receiptTimeout);
    for (const socket of clients) socket.disconnect();
    await new Promise((resolve) => ioServer.close(resolve));
    for (const doc of clientDocs) doc.destroy();
    seed.destroy();
  }
});
