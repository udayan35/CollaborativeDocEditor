import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import Delta from 'quill-delta';
import * as Y from 'yjs';
import { QuillYjsBinding } from './QuillYjsBinding.js';
import { createImageMoveDelta } from './imageMoveDelta.js';
import { hydrateLegacySnapshot } from './documentHydration.js';

class FakeQuill extends EventEmitter {
  constructor() {
    super();
    this.appliedContents = [];
  }

  updateContents(delta, source) {
    this.appliedContents.push({ delta, source });
  }

  setText(text, source) {
    this.text = text;
    this.setTextSource = source;
  }

  getSelection() {
    return null;
  }
}

const createBinding = (doc) => {
  const quill = new FakeQuill();
  const binding = new QuillYjsBinding(quill, doc.getText('shared-text'));
  return { quill, binding };
};

test('preserves selected-word formatting and propagates it to collaborators', () => {
  const firstDoc = new Y.Doc();
  const firstText = firstDoc.getText('shared-text');
  firstText.insert(0, 'hello world');

  const secondDoc = new Y.Doc();
  Y.applyUpdate(secondDoc, Y.encodeStateAsUpdate(firstDoc));
  const { quill: firstQuill } = createBinding(firstDoc);
  const { quill: secondQuill } = createBinding(secondDoc);

  firstQuill.emit('text-change', {
    ops: [
      { retain: 6 },
      { retain: 5, attributes: { size: 'large', bold: true } },
    ],
  }, {}, 'user');

  Y.applyUpdate(secondDoc, Y.encodeStateAsUpdate(firstDoc));

  assert.deepEqual(firstText.toDelta(), [
    { insert: 'hello ' },
    { insert: 'world', attributes: { size: 'large', bold: true } },
  ]);
  assert.ok(secondQuill.appliedContents.some(({ delta }) =>
    delta.ops.some((op) => op.attributes?.size === 'large' && op.attributes?.bold === true)
  ));

  firstDoc.destroy();
  secondDoc.destroy();
});

test('preserves and propagates image embeds to collaborators', () => {
  const firstDoc = new Y.Doc();
  const firstText = firstDoc.getText('shared-text');
  firstText.insert(0, 'photo: ');

  const secondDoc = new Y.Doc();
  Y.applyUpdate(secondDoc, Y.encodeStateAsUpdate(firstDoc));
  const { quill: firstQuill } = createBinding(firstDoc);
  const { quill: secondQuill } = createBinding(secondDoc);
  const image = { image: 'data:image/png;base64,abc123' };

  firstQuill.emit('text-change', {
    ops: [
      { retain: 7 },
      { insert: image },
    ],
  }, {}, 'user');

  Y.applyUpdate(secondDoc, Y.encodeStateAsUpdate(firstDoc));

  assert.deepEqual(firstText.toDelta(), [
    { insert: 'photo: ' },
    { insert: image },
  ]);
  assert.ok(secondQuill.appliedContents.some(({ delta }) =>
    delta.ops.some((op) => op.insert?.image === image.image)
  ));

  firstDoc.destroy();
  secondDoc.destroy();
});

test('preserves image dimensions and rotation in collaborator updates', () => {
  const firstDoc = new Y.Doc();
  const firstText = firstDoc.getText('shared-text');
  firstText.insertEmbed(0, { image: 'data:image/png;base64,abc123' });

  const secondDoc = new Y.Doc();
  Y.applyUpdate(secondDoc, Y.encodeStateAsUpdate(firstDoc));
  const secondText = secondDoc.getText('shared-text');

  firstText.format(0, 1, { width: '320', imageRotation: 90 });
  Y.applyUpdate(secondDoc, Y.encodeStateAsUpdate(firstDoc));

  assert.deepEqual(secondText.toDelta(), [
    {
      insert: { image: 'data:image/png;base64,abc123' },
      attributes: { width: '320', imageRotation: 90 },
    },
  ]);

  firstDoc.destroy();
  secondDoc.destroy();
});

test('moves an image while retaining its embed and format attributes', () => {
  const imageOp = {
    insert: { image: 'data:image/png;base64,abc123' },
    attributes: { width: '320', imageRotation: 90 },
  };

  assert.deepEqual(createImageMoveDelta(2, 7, imageOp), {
    ops: [
      { retain: 2 },
      { delete: 1 },
      { retain: 4 },
      imageOp,
    ],
  });
  assert.deepEqual(createImageMoveDelta(7, 2, imageOp), {
    ops: [
      { retain: 2 },
      imageOp,
      { retain: 5 },
      { delete: 1 },
    ],
  });
  assert.equal(createImageMoveDelta(2, 3, imageOp), null);

  const forwardMove = new Delta()
    .insert('ab')
    .insert(imageOp.insert, imageOp.attributes)
    .insert('cdefghi')
    .compose(new Delta(createImageMoveDelta(2, 7, imageOp)));
  assert.deepEqual(forwardMove.ops, [
    { insert: 'abcdef' },
    imageOp,
    { insert: 'ghi' },
  ]);

  const backwardMove = new Delta()
    .insert('abcdefg')
    .insert(imageOp.insert, imageOp.attributes)
    .insert('hij')
    .compose(new Delta(createImageMoveDelta(7, 2, imageOp)));
  assert.deepEqual(backwardMove.ops, [
    { insert: 'ab' },
    imageOp,
    { insert: 'cdefghij' },
  ]);
});

test('waits for Yjs sync and never appends the snapshot to existing document state', () => {
  const doc = new Y.Doc();
  const ytext = doc.getText('shared-text');
  ytext.insert(0, 'authoritative document');
  const calls = [];
  const binding = {
    setContents: (text) => {
      calls.push(text);
      return true;
    },
  };
  const snapshot = { content: 'legacy snapshot', hasYjsState: true };

  assert.equal(hydrateLegacySnapshot(binding, ytext, snapshot, false), false);
  assert.equal(hydrateLegacySnapshot(binding, ytext, snapshot, true), false);
  assert.deepEqual(calls, []);
  assert.equal(ytext.toString(), 'authoritative document');

  doc.destroy();
});

test('hydrates legacy content once after sync only when Yjs state is empty', () => {
  const doc = new Y.Doc();
  const ytext = doc.getText('shared-text');
  const { binding } = createBinding(doc);
  const snapshot = { content: 'legacy content', hasYjsState: false };

  assert.equal(hydrateLegacySnapshot(binding, ytext, snapshot, false), false);
  assert.equal(ytext.length, 0);
  assert.equal(hydrateLegacySnapshot(binding, ytext, snapshot, true), true);
  assert.equal(hydrateLegacySnapshot(binding, ytext, snapshot, true), false);
  assert.equal(ytext.toString(), 'legacy content');

  binding.destroy();
  doc.destroy();
});
