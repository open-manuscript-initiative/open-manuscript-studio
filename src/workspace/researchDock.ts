import { resolveStudioModuleActivationState, type StudioModuleId, type StudioModuleInstallationPolicy, type StudioModuleManifest, type StudioWorkspaceModulePreferences } from '../modules/types';

/** Order is a presentation hint, never a source of policy or activation. */
export function resolveResearchDockModules<T extends StudioModuleManifest>(
  modules: readonly T[], policy: StudioModuleInstallationPolicy,
  preferences: StudioWorkspaceModulePreferences, order: readonly StudioModuleId[],
): T[] {
  const eligible = modules.filter(module => module.contributions.some(contribution => contribution.slot === 'research-navigation')
    && resolveStudioModuleActivationState(module.id, policy, preferences) === 'active');
  const byId = new Map(eligible.map(module => [module.id, module]));
  const result: T[] = [];
  for (const id of [...order, ...eligible.map(module => module.id)]) {
    const module = byId.get(id);
    if (!module) continue;
    result.push(module);
    byId.delete(id);
  }
  return result;
}

export function moveResearchDockModule(order: readonly StudioModuleId[], id: StudioModuleId, delta: -1 | 1): StudioModuleId[] {
  const result = [...order];
  const index = result.indexOf(id);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= result.length) return result;
  [result[index], result[target]] = [result[target]!, result[index]!];
  return result;
}
