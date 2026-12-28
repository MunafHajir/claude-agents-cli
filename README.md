# claude-agents-cli

A menu of ready-made agents for daily tasks, powered by your own [Claude Code](https://claude.com/claude-code).

> **Status:** early development. Agents work, but creating the Medium draft for you is still to come.

## Agents

| Agent | What it does |
|---|---|
| [Medium writer](agents/medium-writer/README.md) | Turns your idea, outline and notes into a Medium article in your voice |

## Requirements

- Node.js 22.18 or later
- Claude Code, installed and logged in

This tool starts the Claude Code already on your machine. It never asks for, reads or stores your Claude credentials.

## Install

```sh
git clone https://github.com/MunafHajir/claude-agents-cli.git
cd claude-agents-cli
npm install
npm start
```

To run it as `agents` from any folder, also run `npm link`.

## Commands

| Command | What it does |
|---|---|
| `agents` | Choose an agent from the menu |
| `agents list` | List the available agents |
| `agents voice` | Create or update your voice profile |
| `agents doctor` | Check that Claude Code is ready |

## Voice profile

Agents that write can match how you write. On first run, or with `agents voice`, add a few pieces you wrote yourself: `.md` or `.txt` files, pasted text such as LinkedIn posts, or public blog links. Claude describes your style, and you approve or correct it before it is saved.

Your writing and profile stay in `~/.claude-agents-cli/voice`, outside this repo. The text is sent to Claude when a profile is built. To remove it all, delete that folder. Set `CLAUDE_AGENTS_HOME` to keep it somewhere else.

## Add an agent

Each folder in `agents/` is one agent, and appears in the menu automatically. For now, every agent writes an article. It needs a `write.md` with the writing instructions, and an `agent.json`:

```json
{
  "name": "my-agent",
  "title": "My agent",
  "description": "What it does, in one line",
  "inputs": [
    { "id": "idea", "label": "Your idea", "type": "text", "required": true },
    { "id": "notes", "label": "Your notes", "type": "content", "required": false }
  ]
}
```

`name` must match the folder name. A `content` input can be typed or given as a file path.

## Development

```sh
npm run typecheck
npm test
```

## License

[MIT](LICENSE)
