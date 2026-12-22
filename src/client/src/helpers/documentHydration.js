export const hydrateLegacySnapshot = (binding, ytext, snapshot, isSynced) => {
  if (
    !isSynced
    || snapshot?.hasYjsState
    || !snapshot?.content
    || ytext.length > 0
  ) {
    return false;
  }

  return binding.setContents(snapshot.content);
};
