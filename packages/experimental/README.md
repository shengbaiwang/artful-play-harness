# experimental/ — private experimental packages

English | [中文](README.zh.md)

This group contains prototypes and internal-only Cordis plugins that use the repository's real runtime without joining an official release. Its packages are private, carry no stability or support promise, and retain the same engineering, security, documentation, lifecycle, testing, and snapshot requirements as release packages.

| Package | Role | ctx key |
|---|---|---|
| `agent-team/` | Implicit-root Agent Teams roster, durable peer mailbox, shared task DAG, and runtime coordination | `ctx.agentTeams` |
| `tool-agent-team/` | Scoped model-facing Agent Teams tools and collaboration guidance | — |
| `tool-game-design/` | Versioned game-design specification validation and model workflow guidance | — |
| `tool-game-team/` | Validated-design bootstrap into a durable game-development roster and task DAG | — |

The [subtree rules](AGENTS.md) define dependency isolation, release exclusion, and promotion.
