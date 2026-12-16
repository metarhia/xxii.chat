# 011. Calls and recording

## Decision

- Browsers in a call connect to each other, for up to 8 people. The node handles membership and signaling and has no
  media.
- A recording is composed and encoded in the browser of the person who records, and stays there until it is shared.
- Everybody in the call sees a recording or a live stream and can opt out of it.
- Live streaming goes from the browser to a media server with WHIP.

Details: [calls](../features/calls/README.md).

## Why

A small node can offer calls without paying for media traffic or processor time, and the operator never holds a
conversation. Eight people are what an ordinary connection can send to in useful quality.

## Consequences

- Sending grows with each participant, so the picture gets smaller when more people join.
- Recording needs a computer or phone that can encode video while it is in a call.
- The opt-out depends on the client that records.
