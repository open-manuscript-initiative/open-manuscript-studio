# UWS-20F — Read-only selection command isolation

Prevents editing keys, formatting shortcuts, cut/paste and undo/redo from falling through to a native local caret while an experimental logical volume selection is visible and the editor owns focus. Adds cancelable beforeinput interception; noncancelable IME input clears the preview instead. Copy and navigation remain available. This is a keyboard safety fix, not a toolbar integration or atomic live mutation adapter. Pointer-driven toolbar commands still need separate routing. One regression test; CI pending.
