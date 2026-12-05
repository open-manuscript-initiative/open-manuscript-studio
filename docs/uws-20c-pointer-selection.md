# UWS-20C — Cross-study pointer gesture controller

Introduces a mouse gesture state machine that leaves native same-owner selection unchanged until a valid crossing, preserves forward/backward logical direction, clears on invalid hits and cancels stale anchors. The host must supply live coordinate hit testing, scoped event listeners and visual selection rendering; these are not wired yet. Touch and modifier gestures remain native. Three unit tests added. No DOM events intercepted or document mutation enabled. CI pending.
