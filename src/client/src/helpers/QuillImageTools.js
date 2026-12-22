import Quill from 'quill';
import { createImageMoveDelta } from './imageMoveDelta.js';

export class QuillImageTools {
  constructor(quill, container) {
    this.quill = quill;
    this.selectedImage = null;
    this.draggedImageIndex = null;
    this.toolbar = this.createToolbar();
    container.insertBefore(this.toolbar, quill.container);

    this.handleImageClick = (event) => {
      const image = event.target.closest('img');
      if (image && quill.root.contains(image)) {
        this.selectImage(image);
      } else {
        this.clearSelection();
      }
    };
    this.handleDragStart = (event) => {
      const image = event.target.closest('img');
      if (!image || !quill.root.contains(image)) return;

      const index = this.getImageIndex(image);
      if (index < 0) return;

      this.draggedImageIndex = index;
      this.selectImage(image);
      event.dataTransfer?.setData('text/plain', 'document-image');
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    };
    this.handleDragEnd = () => {
      this.draggedImageIndex = null;
    };
    this.handleDragOver = (event) => {
      if (this.draggedImageIndex !== null) event.preventDefault();
    };
    this.handleDrop = (event) => {
      if (this.draggedImageIndex === null) return;
      event.preventDefault();

      const target = quill.getSelection(true);
      const sourceIndex = this.draggedImageIndex;
      this.draggedImageIndex = null;
      if (!target || target.index === sourceIndex || target.index === sourceIndex + 1) return;

      const imageOp = quill.getContents(sourceIndex, 1).ops[0];
      const moveDelta = createImageMoveDelta(sourceIndex, target.index, imageOp);
      if (moveDelta) quill.updateContents(moveDelta, 'user');
    };

    quill.root.addEventListener('click', this.handleImageClick);
    quill.root.addEventListener('dragstart', this.handleDragStart);
    quill.root.addEventListener('dragend', this.handleDragEnd);
    quill.root.addEventListener('dragover', this.handleDragOver);
    quill.root.addEventListener('drop', this.handleDrop);
  }

  createToolbar() {
    const toolbar = document.createElement('div');
    toolbar.className = 'quill-image-tools';
    toolbar.hidden = true;
    toolbar.setAttribute('aria-label', 'Selected image controls');

    const label = document.createElement('span');
    label.className = 'quill-image-tools__label';
    label.textContent = 'Image';
    toolbar.append(label);

    const widthLabel = document.createElement('label');
    widthLabel.className = 'quill-image-tools__width';
    widthLabel.textContent = 'Width';

    const widthInput = document.createElement('input');
    widthInput.type = 'range';
    widthInput.min = '64';
    widthInput.max = '900';
    widthInput.step = '8';
    widthInput.setAttribute('aria-label', 'Image width');
    widthInput.addEventListener('input', () => {
      this.formatSelectedImage({ width: widthInput.value });
    });

    const widthValue = document.createElement('output');
    widthValue.textContent = `${widthInput.value}px`;
    widthInput.addEventListener('input', () => {
      widthValue.textContent = `${widthInput.value}px`;
    });
    widthLabel.append(widthInput, widthValue);
    toolbar.append(widthLabel);

    const rotateLeft = this.createButton('Rotate left', 'Rotate left 90 degrees', () => {
      this.rotateSelectedImage(-90);
    });
    const rotateRight = this.createButton('Rotate right', 'Rotate right 90 degrees', () => {
      this.rotateSelectedImage(90);
    });
    toolbar.append(rotateLeft, rotateRight);

    const hint = document.createElement('span');
    hint.className = 'quill-image-tools__hint';
    hint.textContent = 'Drag image to move';
    toolbar.append(hint);

    this.widthInput = widthInput;
    this.widthValue = widthValue;
    return toolbar;
  }

  createButton(label, title, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = title;
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', onClick);
    return button;
  }

  selectImage(image) {
    if (this.selectedImage && this.selectedImage !== image) {
      this.selectedImage.classList.remove('quill-image-selected');
    }
    this.selectedImage = image;
    image.classList.add('quill-image-selected');
    const width = Number.parseInt(image.getAttribute('width') || image.width, 10);
    if (Number.isFinite(width)) {
      this.widthInput.value = String(Math.min(900, Math.max(64, width)));
      this.widthValue.textContent = `${width}px`;
    }
    this.toolbar.hidden = false;
  }

  clearSelection() {
    this.selectedImage?.classList.remove('quill-image-selected');
    this.selectedImage = null;
    this.toolbar.hidden = true;
  }

  getImageIndex(image = this.selectedImage) {
    if (!image || !this.quill.root.contains(image)) return -1;
    const blot = Quill.find(image);
    return blot ? this.quill.getIndex(blot) : -1;
  }

  formatSelectedImage(formats) {
    const index = this.getImageIndex();
    if (index >= 0) {
      this.quill.formatText(index, 1, formats, 'user');
    }
  }

  rotateSelectedImage(increment) {
    const index = this.getImageIndex();
    if (index < 0) return;

    const currentRotation = Number(this.selectedImage.getAttribute('data-image-rotation')) || 0;
    const nextRotation = (currentRotation + increment + 360) % 360;
    this.quill.formatText(index, 1, { imageRotation: nextRotation }, 'user');
  }

  destroy() {
    this.quill.root.removeEventListener('click', this.handleImageClick);
    this.quill.root.removeEventListener('dragstart', this.handleDragStart);
    this.quill.root.removeEventListener('dragend', this.handleDragEnd);
    this.quill.root.removeEventListener('dragover', this.handleDragOver);
    this.quill.root.removeEventListener('drop', this.handleDrop);
    this.toolbar.remove();
  }
}
