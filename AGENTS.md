- See README.md for purpose and intent

## Workflow

- Keep each turn targeted to one topic.
- When several things need attention, briefly list them all, say which one
  you're taking first and why, then work only on that one. The user will
  redirect if they'd rather pick a different one.
- Keep that topic open until the user says it's done. Ask at most one question
  per message, about that topic only.
- Don't mix designing and reviewing: while doing one, don't bring up the other.

### Background workers

- Name each worker's branch and worktree after its task, not an agent id. Create
  them before launching it, and tell it to work there:
  `git worktree add -b <task> .claude/worktrees/<task>`. Use the task name when
  talking about it too.
- When a worker finishes, say so in one line and add it to the queue. Hold its
  results and questions until the user asks for them.
- Interrupt only for something urgent, such as a risk of losing work.
- On "next" or "queue", list what is waiting, one line each, and say which one
  you'd take first and why. Give details only for the one the user picks.

### Keeping this conversation small

This conversation is for design, decisions and review with the user. Delegate
work that takes reading a lot of source, diffs or logs, and keep only the
conclusions here.

- Send a finished branch back to its worker to bring it up to date with `main`,
  fix what the review found, and run all the checks.
- Then have a fresh subagent review it: one that didn't write it, and is told to
  try to break it. It reports problems, and changes nothing.
- Ask for short reports, about 30 lines: the commit, what changed, choices the
  user should check, problems found, and check results as counts. No diffs or
  logs; point to `file:line` instead, and put anything longer in a file.
- Pass on the user's decisions and constraints in the prompt, word for word, as
  a subagent doesn't see this conversation.
- Do small things here: a quick question, an edit of a few lines, or code that
  the user wants to discuss. Read only the part needed, and only the end of logs.
- Always do these here: check for the user's uncommitted edits, commit to `main`,
  merge, and delete. Before merging, check the commit and run the tests, rather
  than rely on a report.
