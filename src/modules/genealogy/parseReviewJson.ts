export function parseReviewJson(raw: string): unknown {
  // One colon outside strings per member. JSON.parse drops duplicate keys,
  // so compare this count to all surviving members, including nested objects.
  let members = 0, quoted = false;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === '\\') i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (!quoted && raw[i] === ':') members++;
  }
  const parsed: unknown = JSON.parse(raw, (_, value) => {
    if (typeof value === 'number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) throw new Error('copy');
    if (value && typeof value === 'object' && !Array.isArray(value)) members -= Object.keys(value).length;
    return value;
  });
  if (members) throw new Error('copy');
  return parsed;
}
