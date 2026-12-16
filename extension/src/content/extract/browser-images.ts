import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE_PX } from '../../shared/constants';
import type { ImageAcquisitionDeps, NormalizedImageData } from './images';

interface LoadedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

function isDataUrl(url: string): boolean {
  return url.startsWith('data:');
}

function isAllowedSource(url: string): boolean {
  if (isDataUrl(url) || url.startsWith('blob:')) {
    return true;
  }
  try {
    return new URL(url).origin === location.origin;
  } catch {
    return false;
  }
}

async function fetchImage(url: string): Promise<Blob> {
  const response = await fetch(url, {
    credentials: isDataUrl(url) ? 'same-origin' : 'include',
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const blob = await response.blob();
  if (blob.size === 0) {
    throw new Error('empty image');
  }
  if (blob.type && !blob.type.startsWith('image/')) {
    throw new Error(`not an image: ${blob.type}`);
  }
  return blob;
}

function loadWithImageElement(blob: Blob): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('image decode timeout'));
    }, 10_000);
    const cleanup = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };

    image.onload = () => {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (!width || !height) {
        cleanup();
        reject(new Error('image has no dimensions'));
        return;
      }
      clearTimeout(timer);
      resolve({
        source: image,
        width,
        height,
        close: () => URL.revokeObjectURL(url),
      });
    };
    image.onerror = () => {
      cleanup();
      reject(new Error('image decode failed'));
    };
    image.src = url;
  });
}

async function loadImage(blob: Blob, mimeHint: string): Promise<LoadedImage> {
  const isSvg = mimeHint.includes('svg') || blob.type.includes('svg');
  if (!isSvg && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // Fall back to an <img> element.
    }
  }
  return loadWithImageElement(blob);
}

function fitsLimit(dataUrl: string): boolean {
  return dataUrl.length <= MAX_IMAGE_BYTES * 1.4;
}

async function normalizeImage(blob: Blob, mimeHint: string): Promise<NormalizedImageData> {
  const loaded = await loadImage(blob, mimeHint);
  try {
    let width = loaded.width;
    let height = loaded.height;
    const scale = Math.min(1, MAX_IMAGE_EDGE_PX / Math.max(width, height));
    let targetWidth = Math.max(1, Math.round(width * scale));
    let targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('canvas is not available');
    }

    const sourceMime = `${mimeHint} ${blob.type}`.toLowerCase();
    const preferPng = sourceMime.includes('svg') || sourceMime.includes('png');

    for (let attempt = 0; attempt < 5; attempt += 1) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, targetWidth, targetHeight);
      context.drawImage(loaded.source, 0, 0, targetWidth, targetHeight);

      if (preferPng) {
        const png = canvas.toDataURL('image/png');
        if (fitsLimit(png)) {
          return { dataUrl: png, mime: 'image/png', width: targetWidth, height: targetHeight };
        }
      }

      for (let quality = 0.85; quality >= 0.45; quality -= 0.15) {
        const jpeg = canvas.toDataURL('image/jpeg', quality);
        if (fitsLimit(jpeg)) {
          return { dataUrl: jpeg, mime: 'image/jpeg', width: targetWidth, height: targetHeight };
        }
      }

      width = targetWidth;
      height = targetHeight;
      targetWidth = Math.max(1, Math.round(width * 0.75));
      targetHeight = Math.max(1, Math.round(height * 0.75));
    }

    throw new Error('image could not be compressed');
  } finally {
    loaded.close();
  }
}

export function createBrowserImageDeps(): ImageAcquisitionDeps {
  return {
    isAllowedSource,
    fetchImage,
    normalize: normalizeImage,
  };
}
