# 006. Protection of connections

## Decision

- The level of protection is negotiated and can be read by the application and the person.
- Above TLS or DTLS, Metacom opens a session between the two endpoints with its own encryption. GlobalStorage seals
  what it synchronizes.
- A connection that cannot reach the required level fails. A lower one is never taken silently.
- The only connection without encryption that is accepted is a development server named in the configuration, and the
  interface shows a warning.
- The application decides which keys it trusts: a node by the key of the first connection, a person by the
  membership of the account.

## Why

A proxy ends TLS, and people run their own nodes behind other people's proxies. The session between the endpoints
protects the traffic there too.

## Consequences

- The browser refuses a node whose key has changed until a person accepts it.
- Sign-in is bound to the session, so an answer cannot be used on another connection.
