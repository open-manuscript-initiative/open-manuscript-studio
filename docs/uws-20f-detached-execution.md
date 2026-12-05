# UWS-20F/6g — Integrated detached native execution

Combines actual ProseMirror history, canonical projection and working revision preparation in a single detached snapshot publication. The grouped history session confirms every native event before counting a checkpoint request. Tests cover format/undo/redo and second-member rejection. The reference implementation is not a production live editor adapter; plugin side effects, Zustand subscribers, collaboration and persistence remain outside this boundary. No UI activation or actual timer. CI pending.
