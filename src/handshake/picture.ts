/** Das Foto zu einem Handschlag auf eine Größe bringen, die durch zwei Fächer passt */

import { isPicture } from './format';

export function renderPicture(image: HTMLImageElement): string | null {
  const { naturalWidth: width, naturalHeight: height } = image;
  for (const edge of [1280, 1024, 800, 640, 480, 320]) {
    const scale = Math.min(1, edge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    // JPEG kennt keine Durchsichtigkeit
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.7, 0.6, 0.5]) {
      const picture = canvas.toDataURL('image/jpeg', quality);
      if (isPicture(picture)) return picture;
    }
  }
  return null;
}
