export const createImageMoveDelta = (sourceIndex, targetIndex, imageOp) => {
  if (
    !Number.isInteger(sourceIndex)
    || !Number.isInteger(targetIndex)
    || sourceIndex < 0
    || targetIndex < 0
    || targetIndex === sourceIndex
    || targetIndex === sourceIndex + 1
    || !imageOp?.insert
  ) {
    return null;
  }

  const insert = { insert: imageOp.insert };
  if (imageOp.attributes) insert.attributes = imageOp.attributes;

  if (targetIndex < sourceIndex) {
    const ops = [];
    if (targetIndex > 0) ops.push({ retain: targetIndex });
    ops.push(insert);
    if (sourceIndex > targetIndex) ops.push({ retain: sourceIndex - targetIndex });
    ops.push({ delete: 1 });
    return { ops };
  }

  const ops = [];
  if (sourceIndex > 0) ops.push({ retain: sourceIndex });
  ops.push({ delete: 1 });
  if (targetIndex > sourceIndex + 1) {
    ops.push({ retain: targetIndex - sourceIndex - 1 });
  }
  ops.push(insert);
  return { ops };
};
