# @conduit/client

## 3.2.5

### Patch Changes

- cd40eba: With the default transport, a connection no longer loses the first messages sent after a fallback to the server relay. Each side falls back on its own timer, and the receiver's starts later, so the sender could switch first and send before the receiver had switched. The receiver now follows the sender to the relay as soon as its relay messages arrive. A relayed connection also no longer emits `open` twice.
- @conduit/shared@3.2.5

## 3.2.4

### Patch Changes

- db5db41: Sending with the default binary serialization no longer throws `ReferenceError: SharedArrayBuffer is not defined` on pages without cross-origin isolation.
- @conduit/shared@3.2.4

## 3.2.3

### Patch Changes

- abfc328: Incoming data connections open. The answering side now replies to the offer and adopts the caller's data channel, and signaling messages (offers, answers, ICE candidates and relay messages) carry their destination at the top level, where the server routes them. Before this, no data connection could open through a Conduit server.
- @conduit/shared@3.2.3
