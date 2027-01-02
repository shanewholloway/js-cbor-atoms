- See README.md for purpose and intent
- Always feel free to ask questions, make suggestions and seek clarification: the
  user wants that without having to say so.

## House rules

- Small and tree-shakeable comes first: no dependencies, and an import brings in
  only what it needs. Prefer plain, simple code to cleverness or extra options.
- Keep error text out of the bundle: throw the right error class without a
  message, and say why in a comment on the same line. The COSE modules are the
  exception, with short messages such as `cose: not authentic`.
- Text is decoded by the built-in `TextDecoder`, never by hand, character by
  character. That is on purpose, although a loop is faster for short strings: don't
  propose or add one. The only exceptions are text of 0 or 1 byte, and the cache of
  keys in `decoder_core.js`, which compares bytes with a string it already has.
- `src` holds no cryptography and never mentions `subtle`: the caller supplies
  signing, MACs and encryption. `crypto.getRandomValues` is allowed.
- A tag encoder writes at a cursor, `tag_x(c, v)`. One whose content can hold any
  item takes an encoder for it, as `encode.enc`, and writes every inner value by
  it: `fn(c, v)`. The exceptions take content that is encoded already, such as
  `tag_cbor`.

## Workflow

- Keep each turn targeted to one topic.
- When several things need attention, briefly list them all, say which one
  you're taking first and why, then work only on that one. The user will
  redirect if they'd rather pick a different one.
- Keep that topic open until the user says it's done, and ask only about that
  topic. While designing, ask everything at once, as a numbered list with your
  suggested answer to each. Otherwise, ask at most one question per message.
- Don't mix designing and reviewing: while doing one, don't bring up the other.
- When I ask you to look at my edits, fix clear slips (syntax, typos, imports).
  Propose changes to behavior, API or design, and wait.
- Once I've accepted a design, update JSDoc, tests, docs, examples, exports and
  size budgets without asking, then run mise run test:all. While I'm still
  refactoring, leave them alone.

### Worktrees

- The main checkout, on `main`, is the user's, to sketch ideas in. Do all work on a
  task from the queue in a worktree, however small, and also when you do it yourself
  rather than a worker. That way, parallel work doesn't interfere.
- Name the branch and worktree after the task, not an agent id, and create them
  before any edits: `git worktree add -b <task> .claude/worktrees/<task>`. Use the
  task name when talking about it too.
- In the main checkout, only merge what the user accepted, and change what they ask
  you to change there, such as slips in their edits. Uncommitted changes in it are
  theirs: leave them alone, and out of your commits.

### Work that belongs in another session

The user often has several sessions open, on related work, and may lose track of
which one is doing what.

- Before starting on a request, check whether it fits this session better than
  another: compare it with the queue, `git worktree list` and `ListAgents`. If it
  belongs to another task, don't start on it. Say so first, in one line: which
  task, worktree and session it belongs to, and why.
- If that session is running, offer to send it the work, showing the message. Send
  it with `SendMessage` once the user agrees. Sessions get renamed, so take the
  name from `ListAgents` each time, and if it isn't clear which session is the
  right one, ask.
- If there is no such session, or it can't be reached, give a block to copy and
  paste instead, and say where to paste it: an open session, or a new one started
  in that worktree.
- Either way, the message must make sense by itself: the task, the worktree's path
  and branch, what is wanted, the user's decisions word for word, and the files that
  matter. The other session hasn't seen this conversation.
- If it could go either way, say which you'd pick and ask. If it clearly belongs
  here, just do it, without mentioning this.

### Releases

- Before a release, and when asked to update the website, go through "For each release"
  in site/README.md. The user runs `mise run release`, which pushes `main` and the
  tag, and approves the version on npm.

### Background workers

- Create a worker's worktree before launching it, and tell it to work there.
- When a worker finishes, say so in one line and add it to the queue. Hold its
  results and questions until the user asks for them.
- Interrupt only for something urgent, such as a risk of losing work.
- On "next", say in one line which task you're taking and why, then start on it:
  the first in the queue that isn't blocked or running.
- On "queue", list what is waiting, one line each, and say which one you'd take
  first and why. Give details only for the one the user picks.
- Launch workers as the `worker` agent and reviews as the `reviewer` agent. They
  already know the setup and the report format, so the prompt needs only the
  task, the worktree and the user's decisions.

### The queue

The queue is `.claude/queue.ndjson`, so that it outlives the conversation. It
isn't committed. Each line is one task, as a JSON object, in the order you'd
take them:

```json
{"task":"decode-stream","state":"review","branch":"decode-stream","commit":"2dca5ce","summary":"…","decisions":["…"],"questions":["…"],"blocked_by":[],"updated":"2026-12-28"}
```

- `task`, `state`, `summary` and `updated` are always there; leave out the others
  when they don't apply. `state` is `idea`, `design`, `ready`, `running` or `review`.
- `decisions` holds what the user decided, in their words where possible.
- Read it at the start of a session that continues this work, and before
  answering "next" or "queue". Update it whenever a task changes, and check it
  with `jq -c . .claude/queue.ndjson`. Remove a task once it is merged or dropped.
- After a merge, if no workers are running, check that the file has everything
  the next session needs, then suggest `/clear`.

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
  Edits for a task from the queue still go in its worktree.
- Always do these here: check for the user's uncommitted edits, commit to `main`,
  merge, and delete. Before merging, check the commit and run the tests, rather
  than rely on a report.
