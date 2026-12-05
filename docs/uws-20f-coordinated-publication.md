# UWS-20F/6c — Coordinated publication and checkpoint protocol

Adds a coordinator for an exclusive adapter that publishes canonical state, live editor states and grouped history together. Checks exact canonical references after reported success and arms a checkpoint only after confirmation. Blocks stale requests and quarantines uncertain results or post-publication checkpoint errors. Four unit tests with a simulated port. This does not implement the production multi-editor atomic adapter, connect the actual Studio timer or enable editing. CI pending.
