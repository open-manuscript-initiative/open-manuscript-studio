import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

const encoder = new TextEncoder();
const storage = (id: string) => 'omi.ml-dsa-65.v1:' + id;
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function wrappingKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 14 || password.length > 512 || salt.length !== 16) throw Error('Invalid signing key password.');
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Only a locally wrapped seed is persisted. Never put it in a document,
// synchronization payload, exported credential or server request.
export async function registerPqKey(id: string, password: string, challenge: string, spki: string) {
  const name = storage(id);
  if (localStorage.getItem(name)) throw Error('Signing key already exists.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await wrappingKey(password, salt);
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const pair = ml_dsa65.keygen(seed);
  try {
    const pqPublicKey = encode(pair.publicKey);
    const msg = encoder.encode(['OMI-REGISTER-1', challenge, id, spki, pqPublicKey].join('\n'));
    const pqProof = encode(ml_dsa65.sign(msg, pair.secretKey));
    const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(name) }, key, seed);
    localStorage.setItem(name, JSON.stringify({ salt: encode(salt), iv: encode(iv), box: encode(new Uint8Array(box)) }));
    return { pqPublicKey, pqProof };
  } finally { seed.fill(0); pair.secretKey.fill(0); }
}

export async function signWithPqKey(id: string, password: string, expected: string, message: string) {
  const name = storage(id);
  const stored = localStorage.getItem(name);
  if (!stored) throw Error('This device does not have the selected ML-DSA-65 key.');
  const { salt, iv, box } = JSON.parse(stored);
  const key = await wrappingKey(password, decode(salt));
  const seed = new Uint8Array(await crypto.subtle.decrypt({
    name: 'AES-GCM', iv: decode(iv), additionalData: encoder.encode(name),
  }, key, decode(box)));
  const pair = ml_dsa65.keygen(seed);
  try {
    if (encode(pair.publicKey) !== expected) throw Error('Signing key mismatch.');
    return encode(ml_dsa65.sign(encoder.encode(message), pair.secretKey));
  } finally { seed.fill(0); pair.secretKey.fill(0); }
}
