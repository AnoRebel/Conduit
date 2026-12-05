# @conduit/client

## 3.2.3

### Patch Changes

- abfc328: Incoming data connections open. The answering side now replies to the offer and adopts the caller's data channel, and signaling messages (offers, answers, ICE candidates and relay messages) carry their destination at the top level, where the server routes them. Before this, no data connection could open through a Conduit server.
- @conduit/shared@3.2.3
