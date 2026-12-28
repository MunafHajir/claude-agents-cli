# claude-agents-cli

A menu of ready-made agents for daily tasks, powered by your own [Claude Code](https://claude.com/claude-code).

> **Status:** early development. It writes, and learns from your feedback and Medium stats.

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
| `agents feedback` | Say what you changed in an article, so it learns |
| `agents stats` | Enter Medium stats and see what works |
| `agents lessons` | See or remove what it has learned |
| `agents voice` | Create or update your voice profile |
| `agents doctor` | Check that Claude Code is ready |

## Voice profile

Agents that write can match how you write. On first run, or with `agents voice`, add a few pieces you wrote yourself: `.md` or `.txt` files, pasted text such as LinkedIn posts, or public blog links. Claude describes your style, and you approve or correct it before it is saved.

Your writing and profile stay in `~/.claude-agents-cli/voice`, outside this repo. The text is sent to Claude when a profile is built. To remove it all, delete that folder. Set `CLAUDE_AGENTS_HOME` to keep it somewhere else.

## Learning from feedback

After you publish, run `agents feedback`. Paste your final version, score how much the draft sounded like you, and say what felt wrong. Claude compares the two and suggests lessons, such as "End on the last point, without a summary". Only the ones you approve are saved, and every later article follows them.

If you scored the draft 4 or 5, your final version is also kept as a writing sample. Lower-scored ones are not, because they would teach it a voice you said was not yours. Articles, lessons and scores stay in `~/.claude-agents-cli`.

## Learning from stats

The menu asks for an article's Medium numbers 7 to 13 days and 30 to 44 days after publishing, so articles are compared at the same age. You type them in from the story's stats page: this tool never signs in to Medium.

Once five articles have numbers at the same age, `agents stats` can suggest what to try with titles, openings, topics, length and structure. You choose which to use. Stats never change your voice, and with so few articles they are hints, not proof.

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
