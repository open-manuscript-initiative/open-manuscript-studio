/** Runtime opaque platform locations. Never serialized into OMI or recovery. */
export interface NativeFileBinding {
  readonly path: string;
  // Mutable only by a successful verified write in the path queue.
  digest: string | null;
}

export class DocumentFileLocations {
  private locations = new Map<string, NativeFileBinding>();
  get(manuscriptId: string): string | null { return this.getBinding(manuscriptId)?.path ?? null; }
  getBinding(manuscriptId: string): NativeFileBinding | null { return this.locations.get(manuscriptId) ?? null; }
  set(manuscriptId: string, location: string | null, digest: string | null = null): void {
    if (location === null) this.locations.delete(manuscriptId);
    else this.locations.set(manuscriptId, { path: location, digest });
  }
  hasPath(path: string): boolean {
    return Array.from(this.locations.values()).some(binding => binding.path === path);
  }
  clear(): void { this.locations.clear(); }
}
