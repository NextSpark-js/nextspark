# Working with AI agents

A project created with NextSpark tells an AI agent how to work in it. It does not impose a way to organize the work: no phases, commands or roles.

## What a project has

| File | Who reads it |
|---|---|
| `AGENTS.md` | Most agents. Where to edit, what is generated and never edited, and how to check the work. |
| `CLAUDE.md` | Claude Code. It imports `AGENTS.md`. |
| `.agents/skills/nextspark-*/SKILL.md` | Agents that support the Agent Skills standard. |
| `.claude/skills/nextspark-*/SKILL.md` | Claude Code. The same skills. |

`AGENTS.md` and `CLAUDE.md` are yours: NextSpark writes them once, when the project is created, and never changes them.

A skill explains one area: entities, database, API, sign-in, permissions, billing, blocks, design, translations, scheduled actions, tests and the CLI. An agent reads the ones its task needs.

## Keep the skills up to date

The skills ship with `@nextsparkjs/cli`, so they describe the version you have installed. After updating NextSpark, run:

```bash
pnpm nextspark skills sync
```

It writes both folders, updates what changed and removes the skills NextSpark retired. Commit the result. `pnpm nextspark doctor` warns when a copy is not the one of the installed CLI (`NS_AGENT_SKILLS_OUTDATED`).

`sync` replaces edits made to a `nextspark-*` skill. To add your own rules, write them in `AGENTS.md` or in a skill with another name: `sync` never touches those.

A project created before `0.1.0-beta.213` gets the skills with the same command. If its `.gitignore` has `.claude/`, change that line so that the copy for Claude Code is committed:

```text
.claude/*
!.claude/skills/
```

## Remove the old AI workflow

`@nextsparkjs/ai-workflow` is retired: it has no version after `0.1.0-beta.212`, and `nextspark setup:ai` and `sync:ai` only say so. If your project has it, remove it **before** you run `pnpm update-core`, which would look for a version of it that does not exist.

Commit your work first. Then, from the folder where the package is installed:

```bash
# Deletes from .claude/ the files that are still as the package wrote them. The ones you edited or created stay.
P=node_modules/@nextsparkjs/ai-workflow/claude
(cd "$P" && find . -type f) | while read -r f; do cmp -s "$P/$f" ".claude/$f" && rm ".claude/$f"; done
find .claude -type d -empty -delete

pnpm remove -w @nextsparkjs/ai-workflow
```

Look at what is left with `find .claude -type f` (`git status` shows nothing when `.gitignore` has `.claude/`), and delete what you do not use.
