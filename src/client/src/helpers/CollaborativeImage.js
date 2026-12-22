import Quill from 'quill';

const BaseImage = Quill.import('formats/image');
const ROTATION_ATTRIBUTE = 'data-image-rotation';

class CollaborativeImage extends BaseImage {
  static create(value) {
    const image = super.create(value);
    image.setAttribute('draggable', 'true');
    return image;
  }

  static formats(image) {
    const formats = super.formats(image);
    const rotation = image.getAttribute(ROTATION_ATTRIBUTE);
    if (rotation !== null) {
      formats.imageRotation = rotation;
    }
    return formats;
  }

  format(name, value) {
    if (name === 'imageRotation') {
      const degrees = Number(value) || 0;
      this.domNode.setAttribute(ROTATION_ATTRIBUTE, String(degrees));
      this.domNode.style.transform = `rotate(${degrees}deg)`;
      this.domNode.style.transformOrigin = 'center';
      return;
    }
    super.format(name, value);
  }
}

CollaborativeImage.blotName = 'image';
CollaborativeImage.tagName = 'IMG';

export default CollaborativeImage;
