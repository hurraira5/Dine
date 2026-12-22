import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const UPLOADS_ROOT = path.resolve('/tmp/dinegrid-uploads');

const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const ALLOWED_MIME = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
]);

const MAX_IMAGE_BYTES = 3 * 1024 * 1024; // 3 MB

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// Validate magic bytes so spoofed MIME types cannot be uploaded
function detectMagicFormat(buf: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // WEBP: "RIFF" .... "WEBP"
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function saveValidatedImageUpload(params: {
  scope: 'menu' | 'proofs' | 'platform' | 'deposits' | 'branding';
  tenantFolder: string; // e.g. restaurantId or 'payments'
  filename: string;
  mimeType: string;
  dataBase64: string;
}): { relativeUrl: string; storedPath: string; format: string; bytes: number } {
  const { scope, tenantFolder, filename, mimeType, dataBase64 } = params;

  const safeFolder = tenantFolder.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeFolder) {
    throw new Error('Invalid upload folder.');
  }

  const extFromName = path.extname(filename || '').replace('.', '').toLowerCase();
  if (extFromName && !ALLOWED_EXTENSIONS.has(extFromName)) {
    throw new Error('Only JPG, JPEG, PNG, and WEBP images are allowed.');
  }

  const expectedExt = ALLOWED_MIME.get((mimeType || '').toLowerCase());
  if (!expectedExt) {
    throw new Error('Unsupported image MIME type. Please upload JPG, JPEG, PNG, or WEBP.');
  }

  // Strip optional data URI prefix
  const cleanB64 = dataBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  if (!cleanB64) {
    throw new Error('Image data is empty.');
  }

  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Invalid base64 image payload.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Image exceeds the 3 MB maximum size limit.');
  }

  const magic = detectMagicFormat(buffer);
  if (!magic) {
    throw new Error('File contents are not a valid JPG, PNG, or WEBP image.');
  }

  const targetDir = path.resolve(UPLOADS_ROOT, scope, safeFolder);
  if (!targetDir.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  ensureDir(targetDir);

  const uniqueName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${magic}`;
  const fullPath = path.resolve(targetDir, uniqueName);
  if (!fullPath.startsWith(targetDir + path.sep)) {
    throw new Error('Path traversal blocked.');
  }

  fs.writeFileSync(fullPath, buffer);

  const relativeUrl = `/api/uploads/${scope}/${safeFolder}/${uniqueName}`;
  return { relativeUrl, storedPath: fullPath, format: magic, bytes: buffer.length };
}

export function resolveSafeUploadPath(
  scope: string,
  tenantFolder: string,
  filename: string
): string | null {
  if (!['menu', 'proofs', 'platform', 'deposits', 'branding'].includes(scope)) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(tenantFolder)) return null;
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return null;

  const baseDir = path.resolve(UPLOADS_ROOT, scope, tenantFolder);
  const fullPath = path.resolve(baseDir, filename);
  if (!fullPath.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export function deleteUploadedFileByUrl(relativeUrl?: string): void {
  if (!relativeUrl || !relativeUrl.startsWith('/api/uploads/')) return;
  const parts = relativeUrl.replace('/api/uploads/', '').split('/');
  if (parts.length !== 3) return;
  const safePath = resolveSafeUploadPath(parts[0], parts[1], parts[2]);
  if (safePath) {
    try {
      fs.unlinkSync(safePath);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export function getImageContentType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.svg') return 'image/svg+xml';
  return 'image/jpeg';
}

const MAX_LOGO_BYTES = 1_500_000; // 1.5 MB max for fast login page load
const ALLOWED_LOGO_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'svg']);
const ALLOWED_LOGO_MIMES = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/svg+xml', 'svg'],
]);

function sanitizeSvgPayload(rawSvg: string): string {
  const trimmed = rawSvg.replace(/^\uFEFF/, '').trim();
  if (!/<svg[\s>]/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    throw new Error('SVG file must contain a valid <svg> root element.');
  }
  if (/<!(?:ENTITY|DOCTYPE)/i.test(trimmed)) {
    throw new Error('SVG files with DOCTYPE or ENTITY declarations are not allowed.');
  }
  // Remove active script elements, foreignObject, and inline event handlers / javascript URLs
  let safe = trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<script[^>]*\/>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|data|vbscript):[^"]*"|'\s*(?:javascript|data|vbscript):[^']*')/gi, '');

  if (/<script[\s>]/i.test(safe) || /javascript:/i.test(safe)) {
    throw new Error('SVG contains unsupported active script content.');
  }
  return safe;
}

export function saveValidatedLogoUpload(params: {
  filename: string;
  mimeType: string;
  dataBase64: string;
  scope?: 'platform' | 'branding';
  tenantFolder?: string;
}): { relativeUrl: string; storedPath: string; format: string; bytes: number } {
  const { filename, mimeType, dataBase64, scope = 'platform', tenantFolder = 'login' } = params;

  const extFromName = path.extname(filename || '').replace('.', '').toLowerCase();
  if (extFromName && !ALLOWED_LOGO_EXTS.has(extFromName)) {
    throw new Error('Only PNG, JPG, SVG, and WebP logo files are allowed.');
  }

  const expectedExt = ALLOWED_LOGO_MIMES.get((mimeType || '').toLowerCase());
  if (!expectedExt) {
    throw new Error('Unsupported logo file type. Upload PNG, JPG, SVG, or WebP.');
  }

  const cleanB64 = dataBase64
    .replace(/^data:image\/(?:svg\+xml|[a-zA-Z0-9+.-]+);(?:charset=[^;]+;)?base64,/, '')
    .trim();
  if (!cleanB64) {
    throw new Error('Logo file payload is empty.');
  }

  let buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Invalid logo file encoding.');
  }
  if (buffer.length > MAX_LOGO_BYTES) {
    throw new Error('Logo file exceeds the 1.5 MB limit.');
  }

  let format: 'jpg' | 'png' | 'webp' | 'svg';
  if (expectedExt === 'svg') {
    const sanitizedSvg = sanitizeSvgPayload(buffer.toString('utf8'));
    buffer = Buffer.from(sanitizedSvg, 'utf8');
    if (buffer.length > 350_000) {
      throw new Error('SVG logo is too large (maximum 350 KB after cleaning).');
    }
    format = 'svg';
  } else {
    const magic = detectMagicFormat(buffer);
    if (!magic) {
      throw new Error('File contents do not match a valid PNG, JPG, or WebP image.');
    }
    format = magic;
  }

  const safeFolder = tenantFolder.replace(/[^a-zA-Z0-9_-]/g, '') || 'login';
  const targetDir = path.resolve(UPLOADS_ROOT, scope, safeFolder);
  if (!targetDir.startsWith(UPLOADS_ROOT + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  ensureDir(targetDir);

  const uniqueName = `logo_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${format}`;
  const fullPath = path.resolve(targetDir, uniqueName);
  if (!fullPath.startsWith(targetDir + path.sep)) {
    throw new Error('Path traversal blocked.');
  }

  fs.writeFileSync(fullPath, buffer);
  const relativeUrl = `/api/uploads/${scope}/${safeFolder}/${uniqueName}`;
  return { relativeUrl, storedPath: fullPath, format, bytes: buffer.length };
}
