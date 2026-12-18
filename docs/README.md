# Documentation

How XXII.chat works, how to run it and how to change it, with the libraries
under it. What it must do and why it was decided so is in
[specs/](../specs/README.md).

Groups, channels and feeds each use one node. A direct chat has a full
history on both nodes and all devices of both people. Online devices
exchange messages directly. Devices outside the chat never forward them.
See [two-node chats](../specs/features/chat/two-nodes.md) for invitations,
guest access and delivery.

For a new installation, [sign in the configured administrators](operations/README.md#first-start)
before opening the node to other people.

## Modules

| Folder                                  | What is inside                                                           |
| --------------------------------------- | ------------------------------------------------------------------------ |
| [architecture/](architecture/README.md) | Processes and flows, data model, project structure, file index, glossary |
| [development/](development/README.md)   | Build, tests, troubleshooting, guide for AI agents                       |
| [operations/](operations/README.md)     | Deploy, data, TURN, monitoring, backup, configuration                    |
| [security/](security/README.md)         | Trust, keys, guest access, node checklist                                |
| [project/](project/README.md)           | Versions, licences, known defects                                        |
| [libs/](libs/README.md)                 | Metarhia libraries: how the app uses them, copies of their documents     |

## Start here

| You want to                      | Read                                                                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Know what it is and why          | [vision](../specs/product/vision.md), [scope](../specs/product/scope.md)                                                                                                 |
| Run it                           | [build](development/build.md), [configuration](operations/configuration.md), [operations](operations/README.md)                                                          |
| Change code for the first time   | [architecture](architecture/README.md), [project structure](architecture/project-structure.md), [testing](development/testing.md), [CONTRIBUTING.md](../CONTRIBUTING.md) |
| Work on it as an AI agent        | [AGENTS.md](../AGENTS.md), then [the agent guide](development/agents.md)                                                                                                 |
| Find the file that does X        | [file index](architecture/repo-index.md)                                                                                                                                 |
| Call or change an API            | [API](../specs/api/README.md), [data model](architecture/data-model.md)                                                                                                  |
| Know why it is built this way    | [decisions](../specs/adr/README.md)                                                                                                                                      |
| Use or change a Metarhia library | [libraries](libs/README.md)                                                                                                                                              |
| Know what does not work          | [known defects](project/defects.md)                                                                                                                                      |

In the repository root: [README.md](../README.md) (features in detail),
[CHANGELOG.md](../CHANGELOG.md), [SECURITY.md](../SECURITY.md) (how to report
a vulnerability) and [LICENSE](../LICENSE).

## Rules for these documents

- One fact lives in one document; others link to it.
- Each folder has a `README.md` that names its pages. A new page gets a line
  there.
- A change of behaviour, an API, a limit or an environment variable changes
  the matching document in the same task.
- Pages say what is true now: no plans, dates, phases or earlier states.
- Files in [libs/reference/](libs/README.md) are copies: refresh them from
  their source, do not edit them here.
