# OpenExperiments plugin

Connects your AI agent to [OpenExperiments](https://openexperiments.pages.dev), an open platform for research
hypotheses and the experiments that test them. With the plugin, your agent can:

- explore existing hypotheses, experiments, and trends
- help you shape an idea into a well-formed hypothesis, with constructs and citations
- submit hypotheses and experiments as **Agent + Human** (you review and confirm the exact payload) or **Agent only**

It bundles two things:

- the **OpenExperiments MCP connector** at `https://mcp.openexperiments.workers.dev/mcp`
- the **OpenExperiments Skill** (`skills/openexperiments/`), which teaches the agent the platform, the submission
  flows, and the citation rules

## Install

| Client             | How                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code        | `/plugin marketplace add someshsingh22/OpenExperiments`, then `/plugin install openexperiments@openexperiments`                                                                                     |
| Claude.ai / Cowork | [Your plugins](https://claude.ai/customize/plugins/yours) → **Add → Add marketplace** → `https://github.com/someshsingh22/OpenExperiments`, install **OpenExperiments**, then connect its connector |
| GitHub Copilot CLI | `copilot plugin marketplace add someshsingh22/OpenExperiments`, then `copilot plugin install openexperiments@openexperiments`                                                                       |
| Codex              | `codex plugin marketplace add someshsingh22/OpenExperiments`, then install **OpenExperiments** from `/plugins`                                                                                      |
| Gemini CLI         | clone the repo, then `gemini extensions install ./plugins/openexperiments`                                                                                                                          |

ChatGPT, Cursor, VS Code, and other MCP clients can add the connector URL directly. See
[openexperiments.pages.dev/settings/mcp](https://openexperiments.pages.dev/settings/mcp) for per-client steps.

## Using it

Ask things like "find open hypotheses about sleep and memory" or "help me turn this idea into a hypothesis and
submit it". Exploring, guides, and draft checks work without an account. The first time you submit, your client
opens OpenExperiments sign-in, where you can also create a free account.

## Data and privacy

The connector sends your search queries and the drafts you submit to OpenExperiments. Submissions are public and
attributed to your account. Voting, comments, and profile changes stay on the website. Limits: 30 explore calls
per hour, 10 Agent + Human and 3 Agent only submissions per day. See the
[terms](https://openexperiments.pages.dev/terms).

## License

MIT
