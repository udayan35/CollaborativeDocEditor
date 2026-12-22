/**
 * Binding between Quill 1.3.7 and Y.Text for real-time collaboration.
 */
export class QuillYjsBinding {
  constructor(quill, ytext) {
    this.quill = quill;
    this.ytext = ytext;
    this.isUpdating = false;

    this.setupQuillListener();
    this.setupYjsListener();
  }

  setupQuillListener() {
    this.handleQuillChange = (delta, _oldDelta, source) => {
      if (source === 'user' && !this.isUpdating) {
        this.applyQuillChangesToYjs(delta);
      }
    };

    this.quill.on('text-change', this.handleQuillChange);
  }

  setupYjsListener() {
    this.handleYjsChange = event => {
      if (!this.isUpdating) {
        this.applyYjsChangesToQuill(event);
      }
    };

    this.ytext.observe(this.handleYjsChange);
  }

  applyQuillChangesToYjs(delta) {
    if (!delta || !delta.ops) return;

    this.isUpdating = true;

    try {
      this.ytext.applyDelta(delta.ops);
    } catch (error) {
      console.error('Error applying Quill changes to Yjs:', error);
    } finally {
      this.isUpdating = false;
    }
  }

  applyYjsChangesToQuill(event) {
    this.isUpdating = true;

    try {
      if (event.delta.length > 0) {
        const selection = this.quill.getSelection();
        
        this.quill.updateContents({ ops: event.delta }, 'silent');
        
        if (selection) {
          this.quill.setSelection(selection.index, selection.length, 'silent');
        }
      }
    } catch (error) {
      console.error('Error applying Yjs changes to Quill:', error);
    } finally {
      this.isUpdating = false;
    }
  }

  getContents() {
    return this.ytext.toString();
  }

  setContents(text) {
    if (this.ytext.length > 0) return false;

    this.isUpdating = true;
    try {
      if (text) {
        this.ytext.insert(0, text);
      }
      this.quill.setText(text || '', 'silent');
    } finally {
      this.isUpdating = false;
    }
    return true;
  }

  destroy() {
    this.quill.off('text-change', this.handleQuillChange);
    this.ytext.unobserve(this.handleYjsChange);
  }
}
