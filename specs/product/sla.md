# Service levels

XXII.chat is a prototype under the MIT licence, which gives the software "as is",
without warranty. Nobody promises a level of service. An operator of a node can
make an own agreement with its members.

## Levels

| Subject                        | Level                                                                                         |
| ------------------------------ | --------------------------------------------------------------------------------------------- |
| Availability of any node       | Best effort; a restart ends nothing permanently                                               |
| Support                        | GitHub issues and the Metarhia community, best effort                                         |
| Security reports               | See `SECURITY.md` in the repository root, best effort                                         |
| Data on a node                 | The operator's responsibility; no automatic backup exists                                     |
| Compatibility between versions | None before 1.0.0, see [docs/project/version-policy.md](../../docs/project/version-policy.md) |

## What a node outage means for people

Because the app is local first, a node's availability is not the product's
availability.

| While the node is down            | Works                                       | Waits                                |
| --------------------------------- | ------------------------------------------- | ------------------------------------ |
| Open the app, read, search, write | Yes                                         | Sending to people who are not linked |
| Direct messages                   | To devices with a live WebRTC link          | All others                           |
| Running call                      | Media continues between linked participants | Joining, host actions, reconnection  |
| Recording, editing, export        | Yes                                         |                                      |
| Linking a device                  | Over an existing link to that device        | With a new device                    |

## Severity

| Level    | Meaning                                                    |
| -------- | ---------------------------------------------------------- |
| Critical | Private data is exposed, keys leak, or stored data is lost |
| High     | Sign-in, sending or calls fail for many people             |
| Medium   | One feature fails and there is a workaround                |
| Low      | Cosmetic, or documentation                                 |
