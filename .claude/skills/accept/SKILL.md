---
name: accept
description: Squash-merge a finished task branch into local main, test it, and remove its worktree and branch. Use only once the user has accepted the work, by typing /accept or saying so ("accepted", "squash and merge").
argument-hint: "[task]"
---

Merge the accepted task into local `main`: $ARGUMENTS

If no task is named, it is the one under review in this conversation. If that
isn't clear, ask. Do this yourself, not in a subagent. Never push.

1. **Check.** Stop and tell the user if any of these fails:
   - The main checkout is on `main` with nothing staged, and none of the user's
     uncommitted edits are in files that the branch changes.
   - `.claude/worktrees/<task>` has no uncommitted or untracked files.
   - The branch tip is the commit the user reviewed.
   - `git merge-base main <task>` is the tip of `main`. If `main` has moved on,
     the branch must first be brought up to date and tested again.
2. **Merge.** `git merge --squash <task>`, then commit. Match the log's style: a
   past-tense subject that names what was added or changed, then a short body on
   what a reader should know, including breaking changes.
3. **Verify.** `git diff --quiet <task> HEAD` must succeed, showing that the
   commit is exactly what was reviewed. Then run `mise run test:all` in the
   worktree, as the main checkout may hold the user's sketches. If either fails, stop and report it: remove nothing, and don't undo the commit unasked.
4. **Clean up**, only once step 3 has passed. Note the branch's tip first.
   - `git worktree remove .claude/worktrees/<task>`, without `--force`. If git
     refuses, find out why and tell the user.
   - `git branch -D <task>`. It needs `-D` because a squashed branch never counts
     as merged; step 3 is what makes this safe.
5. **Update the queue.** Remove the task's line from `.claude/queue.ndjson`, and
   its name from the `blocked_by` of others. Add breaking changes to the
   `release-notes` task.
6. **Report** in a few lines: the commit, test results, breaking changes, the
   deleted branch's tip, and that nothing was pushed. If no workers are running,
   suggest `/clear`.
