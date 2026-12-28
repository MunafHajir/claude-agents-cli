# Medium writer

Turns your idea, outline and notes into a Medium article that sounds like you.

1. Give it an idea. An outline and notes are optional, typed or from `.md` and `.txt` files.
2. Answer up to three questions, if something important is missing.
3. Read the article, then approve it or ask for changes.
4. Paste it into Medium, edit and publish it yourself.
5. Run `agents feedback` to teach it what you changed.
6. Enter its Medium stats when the menu asks, about 7 and 30 days later.

It does not make up facts, quotes or stories. Gaps are marked `[TODO: ...]`, and suggested pictures `[IMAGE: ...]`. Check the article yourself before publishing.

For the best match, set up a voice profile first with `agents voice`.

## Where articles go

Each article is saved in `~/.claude-agents-cli/drafts` as two files:

- `.md` to edit or keep
- `.html` to publish: open it in a browser, select all, copy, and paste into a new Medium story

## Change how it writes

Edit [`write.md`](write.md). It holds all the writing instructions.
