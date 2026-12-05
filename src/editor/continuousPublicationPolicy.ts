export interface ContinuousPublicationPolicy {
  nextStyles: ReadonlyMap<string, string>;
  defaultStyle: string;
}
const policies = new WeakMap<object, ContinuousPublicationPolicy>();
/** Runtime presentation policy, never a document transaction or stored metadata. */
export function setContinuousPublicationPolicy(owner: object, policy: ContinuousPublicationPolicy): () => void {
  policies.set(owner, policy);
  return () => { if (policies.get(owner) === policy) policies.delete(owner); };
}
export function getContinuousPublicationPolicy(owner: object): ContinuousPublicationPolicy | undefined {
  return policies.get(owner);
}
