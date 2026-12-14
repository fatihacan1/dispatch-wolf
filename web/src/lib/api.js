// Calls to this computer's Wolf node.
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
export const post = (p, body = {}) => api(p, { method: 'POST', body });

// Upload with progress; resolves to {hash, name, mime, size}.
export function upload(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/files?name=${encodeURIComponent(file.name || 'file')}&mime=${encodeURIComponent(file.type || 'application/octet-stream')}`);
    xhr.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => { let d = {}; try { d = JSON.parse(xhr.responseText); } catch {} xhr.status < 300 ? resolve(d) : reject(new Error(d.error || 'Upload failed')); };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.send(file);
  });
}
export const fileUrl = (hash, download) => `/api/files/${hash}${download ? '?download=1' : ''}`;

// Image size, so the chat can reserve the space before the picture arrives.
export function imageSize(file) {
  return new Promise(resolve => {
    if (!file.type.startsWith('image/')) return resolve({});
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => { resolve({ w: img.naturalWidth, h: img.naturalHeight }); URL.revokeObjectURL(url); };
    img.onerror = () => { resolve({}); URL.revokeObjectURL(url); };
    img.src = url;
  });
}

// Square-crop a picture to 256px for a profile photo.
export async function squareAvatar(file) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas'); c.width = c.height = 256;
  c.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 256, 256);
  const blob = await new Promise(r => c.toBlob(r, 'image/webp', 0.9));
  return new File([blob], 'avatar.webp', { type: 'image/webp' });
}
