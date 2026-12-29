import { privateLatexSource } from './privateArchive.mjs';

export function validate(job) {
  if (!Array.isArray(job.files) || !job.files.length || job.files.length > 256) throw Error('Invalid project');
  let size = 0;
  const seen = new Set();
  for (const { name, source } of job.files) {
    if (typeof name !== 'string' || name.length > 255 || name.split('/').length > 9 ||
        name.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part.trim() !== part ||
          /[\\:*?"<>|\p{Cc}\p{Cf}]/u.test(part)) || seen.has(name) ||
        typeof source !== 'string' || source.includes('\0') || privateLatexSource(name, source) || Buffer.byteLength(source) > 262144) throw Error('Invalid source');
    seen.add(name);
    size += Buffer.byteLength(source);
  }
  if (size > 4194304) throw Error('Project too large');
}
