import { sha256HexSync } from '../../model/stateDigest';
import type { Listing } from './client';

// Store only an explicitly chosen destination on this device. A remembered
// destination never grants access or triggers a request when a project opens.
type Destination = { name: string; branch: string; folder: string };
export function destinationFor(user: string | undefined, project: string) {
  const key = 'omi.github.v1.' + sha256HexSync(new TextEncoder().encode(JSON.stringify([user, project])));
  return {
    read(): Destination | undefined {
      try {
        const { name, branch, folder } = JSON.parse(localStorage.getItem(key) || '{}');
        if ([name, branch, folder].every(value => typeof value === 'string')) return { name, branch, folder };
      } catch { /* Optional local preferences may be unavailable. */ }
    },
    save(listing?: Listing) {
      try {
        if (listing) {
          const { repo, branch, folder } = listing;
          localStorage.setItem(key, JSON.stringify({ name: repo.name, branch, folder }));
        } else localStorage.removeItem(key);
        return true;
      } catch { return false; }
    },
  };
}
