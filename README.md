# claude-agents-cli

A menu of ready-made agents for daily tasks, powered by your own [Claude Code](https://claude.com/claude-code).

> **Status:** early development. The menu and startup checks work; the first agent, a Medium article writer, is next.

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
| `agents doctor` | Check that Claude Code is ready |

## Add an agent

Each folder in `agents/` is one agent, and appears in the menu automatically. It needs an `agent.json`:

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
