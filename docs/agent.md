# The PM agent API (switched off)

`Agent.gs` contains an API that lets an automated project-manager agent read the tracker and make a small set of changes
(RAID and backlog fields, schedule changes that wait for a person to review, a drafted weekly narrative). It is part of
the tracker code because the page and the scheduler share helpers with it.

**It ships switched off.** Nothing happens until the sheet owner runs `setupAgentUser` from the editor, which creates an
agent row in the Team and Access tabs. The `tracker-setup` skill never runs it.

If you want it:

1. Change `AGENT_EMAIL` at the top of `Agent.gs` to an alias you control. The default is `pm-agent@example.com`.
2. Read the comments at the top of `Agent.gs` for the limits (writes a day, fields it may change, what it can never do).
3. Set the Script Property named in `AGENT_PW_PROPERTY`, run `setupAgentUser`, and keep the agent password out of chat, files and repos.
4. The Admin page has a Pause agent button that refuses the agent everywhere at once.

The agent test suite from the original project is not included in this release, so enabling it is at your own risk.
