import { io, type Socket } from 'socket.io-client';
import type { OrderStatus } from '../../shared/types.ts';

// Keep auth token strictly in JS memory (never localStorage or sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'DineGrid-Console',
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(
      typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`
    ) as Error & { status?: number; mustChangePassword?: boolean; code?: string };
    err.status = res.status;
    err.mustChangePassword = Boolean(data?.mustChangePassword);
    err.code = typeof data?.code === 'string' ? data.code : undefined;
    throw err;
  }
  return data as T;
}

export function createRealtimeSocket(): Socket {
  return io({
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    withCredentials: true,
    auth: authToken ? { token: authToken } : undefined,
  });
}

export function formatPKR(amount: number): string {
  return `Rs. ${Math.round(amount).toLocaleString('en-PK')}`;
}

export function formatPKRCode(amount: number): string {
  return `PKR ${Math.round(amount).toLocaleString('en-PK')}`;
}

export function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-PK', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function formatDateOnly(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-PK', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export interface ValidatedImagePayload {
  filename: string;
  mimeType: string;
  dataBase64: string;
  previewDataUrl: string;
}

const ALLOWED_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp'];
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_IMAGE_SIZE_BYTES = 3 * 1024 * 1024; // 3MB

export async function validateAndReadImageFile(file: File): Promise<ValidatedImagePayload> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!ALLOWED_IMAGE_EXTS.includes(ext) && !ALLOWED_IMAGE_MIMES.has(file.type.toLowerCase())) {
    throw new Error('Only JPG, JPEG, PNG, and WEBP image files are allowed.');
  }
  if (file.size <= 0) {
    throw new Error('Selected file is empty.');
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(
      `Image is too large (${(file.size / (1024 * 1024)).toFixed(2)} MB). Maximum allowed size is 3 MB.`
    );
  }

  const previewDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read selected image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });

  const commaIdx = previewDataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid image encoding.');
  }

  const mimeType =
    file.type ||
    (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg');

  return {
    filename: file.name,
    mimeType,
    dataBase64: previewDataUrl.slice(commaIdx + 1),
    previewDataUrl,
  };
}

const ALLOWED_LOGO_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'svg'];
const ALLOWED_LOGO_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/svg+xml',
]);
const MAX_RAW_LOGO_BYTES = 3 * 1024 * 1024; // 3 MB raw input before compression

export async function validateAndCompressLogoFile(file: File): Promise<ValidatedImagePayload> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = file.type.toLowerCase();
  if (!ALLOWED_LOGO_EXTS.includes(ext) && !ALLOWED_LOGO_MIMES.has(mime)) {
    throw new Error('Only PNG, JPG, SVG, and WebP logo files are allowed.');
  }
  if (file.size <= 0) {
    throw new Error('Selected logo file is empty.');
  }
  if (file.size > MAX_RAW_LOGO_BYTES) {
    throw new Error('Logo file is too large. Please pick an image under 3 MB.');
  }

  // Handle SVG cleanly as validated UTF-8 base64
  if (ext === 'svg' || mime === 'image/svg+xml') {
    const svgText = await file.text();
    if (!/<svg[\s>]/i.test(svgText)) {
      throw new Error('Selected SVG file does not contain a valid <svg> graphic.');
    }
    if (svgText.length > 350_000) {
      throw new Error('SVG file is too large (maximum 350 KB).');
    }
    const encoded = btoa(unescape(encodeURIComponent(svgText)));
    return {
      filename: file.name,
      mimeType: 'image/svg+xml',
      dataBase64: encoded,
      previewDataUrl: `data:image/svg+xml;base64,${encoded}`,
    };
  }

  // Compress raster PNG/JPG/WebP down to <= 512px max dimension using WebP (or PNG fallback)
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read logo file.'));
    reader.onerror = () => reject(new Error('Failed to read logo file.'));
    reader.readAsDataURL(file);
  });

  const compressedDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxSide = 512;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const scale = maxSide / Math.max(width, height);
          width = Math.max(1, Math.round(width * scale));
          height = Math.max(1, Math.round(height * scale));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const webpUrl = canvas.toDataURL('image/webp', 0.86);
        if (webpUrl.startsWith('data:image/webp')) {
          resolve(webpUrl);
        } else {
          resolve(canvas.toDataURL('image/png'));
        }
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });

  const commaIdx = compressedDataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid compressed logo encoding.');
  }
  const headerMimeMatch = compressedDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
  const outMime = headerMimeMatch?.[1] || (mime || 'image/png');
  const outExt = outMime === 'image/webp' ? 'webp' : outMime === 'image/png' ? 'png' : 'jpg';
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'logo';

  return {
    filename: `${baseName}.${outExt}`,
    mimeType: outMime,
    dataBase64: compressedDataUrl.slice(commaIdx + 1),
    previewDataUrl: compressedDataUrl,
  };
}

export async function fetchProtectedBlobUrl(url: string): Promise<string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'DineGrid-Console',
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  const res = await fetch(url, { credentials: 'include', headers });
  if (!res.ok) {
    throw new Error(`Could not load protected asset (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function formatOrderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'received':
      return 'Received';
    case 'accepted':
      return 'Accepted / Confirmed';
    case 'preparing':
      return 'Preparation';
    case 'ready':
      return 'Ready';
    case 'out_for_delivery':
      return 'Out for delivery';
    case 'ready_for_pickup':
      return 'Ready for Pickup';
    case 'delivered':
      return 'Delivered';
    case 'completed':
      return 'Completed';
    case 'rejected':
      return 'Rejected / Cancelled';
    default:
      return status;
  }
}

export function formatPaymentMethodLabel(method: string): string {
  switch (method) {
    case 'cash_on_delivery':
      return 'Cash on Delivery';
    case 'pay_at_pickup':
      return 'Pay at Pickup';
    case 'online_payment':
      return 'Online Payment';
    default:
      return method;
  }
}

export function formatPaymentChannelLabel(channel?: string): string {
  switch (channel) {
    case 'cash':
      return 'Cash';
    case 'card':
      return 'Card';
    case 'qr':
      return 'QR Pay';
    case 'bank_transfer':
      return 'Bank Transfer';
    default:
      return 'Cash';
  }
}

// Dedicated, unmistakably bright 3-note ascending chime ONLY for newly received customer orders
export function playNewOrderChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const strike = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.28, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    // Double triple-bell cadence so staff immediately recognize a brand-new order
    strike(783.99, now, 0.16); // G5
    strike(1046.5, now + 0.12, 0.18); // C6
    strike(1318.51, now + 0.24, 0.32); // E6
    strike(1046.5, now + 0.62, 0.14); // C6
    strike(1567.98, now + 0.74, 0.36); // G6
  } catch {
    // Browser autoplay policies may mute audio until user interacts
  }
}

// Distinct, softer single-chord status update / KDS ready tone (different wave + lower frequency)
export function playStatusUpdateTone(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.12);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  } catch {
    // Ignore autoplay errors
  }
}

