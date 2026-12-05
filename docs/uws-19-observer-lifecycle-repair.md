# UWS-19 observer lifecycle repair

The #1246 browser diagnostic proves invalid chronology despite two correct owners. ProseMirror can recreate plugin views when plugins are reconfigured. Preserve a registration across synchronous recreation only when the exact native history state and document are unchanged; defer actual removal to a microtask. Unobserved changes still invalidate. Add first invalidation reason to diagnostics and a lifecycle regression test. The suspected lifecycle cause is not yet verified by a browser rerun. Keep strict acceptance test and opt-in feature unchanged.
