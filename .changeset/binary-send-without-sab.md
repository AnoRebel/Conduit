---
"@conduit/client": patch
---

Sending with the default binary serialization no longer throws `ReferenceError: SharedArrayBuffer is not defined` on pages without cross-origin isolation.
