---
"@conduit/client": patch
---

With the default transport, a connection no longer loses the first messages sent after a fallback to the server relay. Each side falls back on its own timer, and the receiver's starts later, so the sender could switch first and send before the receiver had switched. The receiver now follows the sender to the relay as soon as its relay messages arrive. A relayed connection also no longer emits `open` twice.
