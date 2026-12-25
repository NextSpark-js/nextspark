# Core Update Command

## Introduction

`update-core` moves a NextSpark project to another release of the `@nextsparkjs` packages.

A project takes NextSpark from npm: `package.json` pins `@nextsparkjs/core`, `@nextsparkjs/cli` and the other `@nextsparkjs` packages to one version, `src/app/` is generated from the installed core by `nextspark prepare` (`dev` and `build` run it too) and is git-ignored. Project-owned source stays in the root-first directories such as `entities/`, `plugins/`, `api/`, and `templates/`. An update sets those pins to the new version, installs it, and regenerates `src/app/`; it does not replace project-owned source. `template.version` in `nextspark.config.ts` is part of that: it is the version the project was created with, nothing reads it, and `update-core` leaves it as it is; the installed version is the one pinned in `package.json`.

---

## Quick Reference

```bash
pnpm update-core                            # Update to the version npm tags latest
pnpm update-core --version 0.1.0-beta.189   # Update to a specific version
pnpm update-core --branch                   # Create update/<version> and update there
pnpm update-core --no-dependency-floors     # Do not raise next, react, better-auth, zod; list them

pnpm update-core --list                     # List published versions
pnpm update-core --check                    # Say whether a newer version is published
pnpm update-core --current                  # Show the installed version
pnpm update-core --help                     # Help
```

`update-core` is a command of `@nextsparkjs/core` itself, so `pnpm update-core` works in any project that installs a release of core that ships it, whether or not its `package.json` has an `update-core` script.

`update-core` goes straight to the target: it does not stop at the versions in between. A project that skips versions (`0.1.0-beta.205` to `0.1.0-beta.207`, say) applies the "Upgrading from" section of every version in between, oldest first, from the `CHANGELOG.md` of `@nextsparkjs/core` (`node_modules/@nextsparkjs/core/CHANGELOG.md`), after the update and before the build. The links of that file to `./docs/...` go to the documentation in the repository (`https://github.com/NextSpark-js/nextspark/tree/main/packages/core/docs`): the package ships only `docs/17-updates/`, so they do not open from `node_modules`.

The rewrites of project code (the "Project code" row below) of every version in between run by themselves: `update-core` applies each code migration of the releases it crosses, so those do not need to be done by hand. That holds when the installed version is 0.1.0-beta.200 or later: the updater that runs is the installed one, and an older one has no such step (run `code-migrations.mjs` as that row says).

Run it where the `package.json` that depends on `@nextsparkjs/core` is: the project root, or `web/` in a web-mobile project. `pnpm install` runs where `pnpm-lock.yaml` is, which in a web-mobile project is the directory above `web/`.

In a web-mobile project `update-core` writes `web/package.json` and, for the floors, the project's other workspace packages (see the table below), not their `@nextsparkjs` pins. `@nextsparkjs` pins in `mobile/package.json` or in the workspace root's `package.json` (`@nextsparkjs/ai-workflow`, say) stay where they were; the run ends by listing each one that is not at the target, and the `pnpm install` to run after you set them.

In a web-mobile project whose `web/` has a `pnpm-workspace.yaml` of its own, as projects `create-nextspark-app` generates have had, pnpm 11 takes `web/` for a workspace of its own and installs it before running any script there: `pnpm update-core` fails in that install (`ERR_PNPM_IGNORED_BUILDS`) before `update-core` starts, having written `web/pnpm-lock.yaml` and `web/pnpm-workspace.yaml`. Run it from `web/` as `pnpm --config.verify-deps-before-run=false update-core`, which skips that install.

When changing pnpm major versions with Corepack, check which `packageManager` pin applies: Corepack reads it from the nearest `package.json` that declares one, which can be in a parent directory. If the nearest `package.json` declares `packageManager`, first update it to the target major so Corepack permits it. A project `create-nextspark-app` generates does not declare one, so a pin in a parent directory, or none, decides the pnpm. Corepack needs Node.js 22.14.0 or later to download pnpm: Corepack in Node.js 22.13.x fails with `Cannot find matching keyid`. pnpm 11 can reject a lockfile written by pnpm 9 or 10 while it contains a dependency published less than a day ago (`ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`). Keep the release-age policy and regenerate the lockfile instead of weakening it:

```bash
pnpm clean --lockfile
pnpm install
```

---

## What Gets Updated

| What | How |
|------|-----|
| `package.json` | The versions of the `@nextsparkjs` packages, all set to exactly the target. A `^` or `~` range is replaced by the exact version: with a range, `pnpm install` takes the newest published version the range allows, which can be newer than the target. Then, once the new core is installed, the dependencies the project declares below core's *peer* dependencies (`next`, `react`, `react-dom` and the optional ones it declares) and below `better-auth` and `zod`, which cannot sit next to a second copy, are set to core's range (the field it was declared in is kept) and installed again, before `nextspark prepare` runs. Every other dependency below core's range is only listed; `--no-dependency-floors` lists all of them (see [After a Successful Update](#after-a-successful-update)). |
| `package.json` of the workspace packages that are the project's | The packages of the workspace (the importers of `pnpm-lock.yaml`, so the globs and exclusions of `pnpm-workspace.yaml` are the ones pnpm applied) that declare `@nextsparkjs/core` in any field (a local plugin has it as a peer), and the ones the project, or one of those, reaches through `workspace:` or `link:`, along the whole chain: a rule close to the one `nextspark doctor` uses. In them, only `next`, `react`, `react-dom`, `better-auth` and `zod` are raised to the range the project gets, in `dependencies`, `devDependencies`, `optionalDependencies` and `peerDependencies`, in the same second install, so the lockfile ends with one copy; core's optional peers (`nodemailer`, ...) are not. A peer range that already allows core's version (`>=16`) or sits above it (`^16.5.0`) is kept; `~16.3.8` moves to core's range. The indentation and the final newline of each file are kept, and the run says what changed in each one. A spec that is not a semver range (`workspace:`, `link:`, `file:`, `catalog:`, a tag) is listed, not rewritten. |
| `pnpm-lock.yaml`, `node_modules/` | `pnpm install`, run where `pnpm-lock.yaml` is |
| Project code | The rewrites a release between the installed version and the target needs, from the list of the core just installed, in the `.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.mts` and `.cts` files of the project, but not tests (`*.test.*`, `*.spec.*`, `*.stories.*`, `tests/`, `__tests__/`, `cypress/`), type declarations, `public/`, build output, `node_modules/`, generated `src/app/` or directories starting with a dot (the files `nextspark doctor` looks at for `NS_NEXT_THEMES_IMPORT`), each file it changes listed. `0.1.0-beta.200`: the named imports and re-exports of `useTheme`, `ThemeProvider` and their types from `next-themes` point at `@nextsparkjs/core/providers/theme-provider`; a file that loads `next-themes` another way is listed, not rewritten, and `next-themes` stays in `package.json`. An updater older than 0.1.0-beta.200 has no such step: after an update it ran, run `node node_modules/@nextsparkjs/core/scripts/maintenance/code-migrations.mjs <version>` in the project. `0.1.0-beta.202`: the dashboard layout of a project created from the `crm` or `productivity` template, `templates/dashboard/(main)/layout.tsx`, is replaced by the new template layout when it is the one a template published (the client component goes to `templates/shared/`), so the entity detail and edit pages find the entity registry; a layout the project changed is not touched, and the run lists it with what to do: render its content inside `EntityRegistryHydrator`. |
| `plugins/<name>/` (a first-party plugin copy) | A copy of a first-party plugin (`@nextsparkjs/plugin-*`, its `package.json` says which) that `add:plugin` or `create-nextspark-app` made at a version older than the target is replaced with the plugin's target version, as `nextspark add:plugin <plugin> --version <target> --force` does, and the plugin's `dependencies` are set in `package.json`, before the install. Only a copy that is byte for byte the published version it was copied from is replaced: `update-core` downloads that version with `npm pack`, run in the project so its `.npmrc` (a registry mirror, credentials) applies, and compares files, symlinks and directories (an empty directory too; file modes are not compared, and are kept when the copy is replaced). Line endings are compared as they are: a checkout that converts them (`core.autocrlf` on Windows) shows the copy as changed. Any other outdated copy is left as it is and the update of core goes on: a copy that differs (the files changed, added or removed are listed), a plugin not published at the target, a version that can't be downloaded (one no longer on the registry too) and a `plugins/<name>/package.json` that is not valid JSON. Each is listed, when the run starts and again in its final report, with the command that replaces it, `pnpm exec nextspark add:plugin <plugin> -v <target> --force`, which discards the changes made to the copy: bring back the ones you need and commit. `nextspark prepare` may stop on such a copy, as it did before `update-core` replaced copies. A copy it reports does not keep a later run from answering `Already on`. A copy at or above the target, and a plugin that is not first-party, are left alone. The run lists each copy it replaced, and the new migrations it brought, with `pnpm db:migrate` among the next steps. This applies from the release after 0.1.0-beta.203: the updater that runs is the one installed in your project, so from 0.1.0-beta.203 or earlier refresh each copy by hand first (see [Plugin copies from 0.1.0-beta.203 or earlier](#plugin-copies-from-010-beta203-or-earlier)). |
| `src/app/`, `.nextspark/` | `nextspark prepare`, which regenerates the host and the registries from the new core (both are git-ignored) |
| `.next/` | Removed, so the next build starts clean |
| `core.version.json` | Written last, only when everything above succeeded |

### What `update-core` Itself Never Writes

- The rest of `package.json`: name, scripts, and dependencies that are at or above what the new core needs. With `--no-dependency-floors` the run ends by listing the ones below it instead of raising them (see [After a Successful Update](#after-a-successful-update))
- `api/`, `blocks/`, `components/`, `config/`, `entities/`, `lib/`, `messages/`, `migrations/`, `plugins/`, `public/`, `styles/`, `templates/`, and `tests/`: project-owned root-first source, except for the rewrites under Project code and the first-party plugin copies above
- `next.config.mjs`, `tsconfig.json`, `i18n.ts`, `src/instrumentation.ts`, `proxy.ts` or `middleware.ts`: project files. `nextspark sync:app`, which used to update them, was [removed in 0.1.0-beta.192](./05-sync-app-removal.md); a change a new release needs in one of them is in its release notes. Your own headers, redirects, rewrites and CSP sources can live in `next.config.extend.mjs` instead of the Next config, which upgrades leave alone (see [Extending the headers, redirects, rewrites and CSP](../06-authentication/07-security-best-practices.md#extending-the-headers-redirects-rewrites-and-csp)). One exception: `nextspark prepare`, which update-core runs, replaces a `src/proxy.ts`, `src/middleware.ts` or `src/instrumentation.ts` that is byte for byte a template an earlier core shipped with the current template (a facade over `@nextsparkjs/core/proxy` or `@nextsparkjs/core/instrumentation`), and says so; an `instrumentation.ts` at the project root that is such a template moves to `src/instrumentation.ts`, where Next.js loads it (`NS_INSTRUMENTATION_MOVED`). A file with any change of yours is kept, and prepare prints the replacement to make (`NS_PROXY_FACADE_MISSING`, `NS_INSTRUMENTATION_FACADE_MISSING`, `NS_INSTRUMENTATION_NOT_LOADED`)
- `.env*`: environment files

The lifecycle scripts `pnpm install` runs are not bound by this list: they can write anywhere in the project. That is why a run that stops partway is rolled back through git, as a whole (see [When a Run Stops Partway](#when-a-run-stops-partway)).

---

## Before Anything Changes

The update stops, says why and leaves the project as it was when:

- the project isn't in a git repository, or the repository has no commit yet: a run that stops partway is rolled back by returning to the commit it started from
- `pnpm-lock.yaml` (in a web-mobile project, the one above `web/`) is missing or isn't committed: the rollback installs exactly what the lockfile of the commit it returns to records
- the project has uncommitted changes, including untracked files that aren't ignored and changes inside submodules (also when `.gitmodules` or your git config tells `git status` to ignore them). Commit or stash them first: the rollback returns to the commit the update started from and removes untracked files, so it would discard them. There are no exceptions, not even for changes an earlier run of `update-core` left
- a `@nextsparkjs` package in `package.json` isn't published at the target version
- the target is older than the installed version (`src/app/` would be synced back, and applied migrations can't be undone)
- `package.json` takes a `@nextsparkjs` package from somewhere other than the registry (`file:`, `link:`, `workspace:`, a git URL)
- `@nextsparkjs/core` isn't installed yet (run `pnpm install` first) or `@nextsparkjs/cli` isn't a dependency
- the command is not running inside the project tree containing `nextspark.config.ts`
- the project has submodules and git can't list the branch each checked-out one is on (`git submodule foreach` fails), which the rollback needs to put them back on their branches
- `--branch` is given and `update/<version>` already exists
- the project keeps the framework in `core/`, the layout from before NextSpark shipped as npm packages

If you set the `@nextsparkjs` versions in `package.json` by hand and didn't install them, pnpm 11 installs them before it runs any script, `update-core` included: those changes to the lockfile and `node_modules` happen before `update-core` starts, and it then refuses the uncommitted `package.json`. To run it without that install, use `pnpm --config.verify-deps-before-run=false update-core`.

When every `@nextsparkjs` package in `package.json` is already pinned exactly to the target, `node_modules` holds the target for each of them, `.nextspark/generation.json` records that `src/app/` was generated from the target, no update to the target stopped at `nextspark prepare` or after it (an update writes `node_modules/.cache/nextspark-update-core.json` just before prepare and removes it once the version is recorded: a `.nextspark/` generated by an earlier run that was rolled back can name the target, since the rollback leaves ignored files as they are) and no first-party plugin copy is left to replace (one it reports and leaves as it is does not count), there is nothing to update: it says `Already on <version>`, exits 0 and changes nothing. That is decided from those, not from `core.version.json`. When the packages are on the target but `src/app/` was generated from another core (or no finished generation is recorded), or a plugin copy is older, the run says so and goes through the whole update again, which finishes what an earlier run did not get through: after a `nextspark prepare` that failed, fix the cause, commit, and run the same `update-core --version <version>`; the install finds nothing to do, and prepare and `core.version.json` follow. `core.version.json` keeps the version the update started from as `previousVersion`, and one that already names the target (a fresh clone of an updated project, which has no `.nextspark/` and so runs prepare) is left as it is. A `^` or `~` range is not taken for the target, even one starting at it with the target installed: the update runs, sets it to the exact version, installs (which updates the lockfile to match) and syncs `src/app/`, as for any other version.

Files `.gitignore` ignores don't make the tree unclean, and the rollback can't restore them (see [What the Rollback Can't Restore](#what-the-rollback-cant-restore)): if you keep files that matter there, like `.env`, back them up before updating.

---

## When a Run Stops Partway

Just before its first change, the update prints the commit it starts from and the command that rolls back to it. Don't work in the project while the update runs: the rollback removes untracked files, including ones you create meanwhile.

From there on, if a step fails, anything else goes wrong (for example, creating the `--branch` branch or writing `core.version.json` fails), or the run is interrupted with Ctrl-C (`SIGINT`), `SIGTERM` or `SIGHUP`, the update:

1. stops the step that is running, together with the processes it started in its process group, such as the lifecycle scripts of `pnpm install`. On a signal, it passes the signal on to them; whatever is still running 5 seconds after the signal arrived is killed with `SIGKILL`. A second signal doesn't restart or shorten that wait (a Ctrl-C can arrive twice, once from the terminal and once passed on by `pnpm`). When a step's command exits, failing or not, and processes it started are still running half a second later, they get `SIGTERM`, and `SIGKILL` 5 seconds later; after a step that succeeded, the update says so and goes on, unless one of them survived `SIGKILL`, which fails the update. (On Windows, see [When the Run Is Killed](#when-the-run-is-killed).);
2. undoes nothing;
3. prints what stopped it; whether any process of the step's process group was still running 5 seconds after the signal and had to be killed; the steps it finished and the ones it never reached; what `git status` shows now; and the rollback;
4. exits non-zero: 1 for a failure, 128 plus the signal's number for an interruption (130 for `SIGINT`, 143 for `SIGTERM`).

```
========================================
  Update to 0.1.0-beta.189 did not finish
========================================

  Interrupted by SIGINT during: pnpm install
  No process in the process group of pnpm install was left running after the signal.

  Done before that:
    - package.json: @nextsparkjs/core 0.1.0-beta.188 -> 0.1.0-beta.189, ...

  Not reached:
    - nextspark prepare
    - write core.version.json

  Nothing was undone. A step that stopped may have written part of its work, and the
  lifecycle scripts pnpm install runs can write anywhere in the project.
  git status now (files .gitignore ignores, like node_modules, are not listed):
     M package.json

  To put the project back at the commit the update started from, run here:
    git reset --hard 1a2b3c4d5e6f && git clean -fd && rm -rf node_modules && pnpm install --frozen-lockfile
  Then run update-core --version 0.1.0-beta.189 again.
```

If the step's processes were still running 5 seconds after the signal, the second line reads `Processes in the process group of pnpm install were still running 5 s after the signal, and were killed with SIGKILL.`, followed by a warning if any of them was still running after that. The first line says `before` instead of `during`, as in `Failed before: pnpm install (its guard process exited (SIGKILL))`, when `update-core` never let the step's command start: the signal came, or the step's guard process died, before `update-core` had the step's process group (see [When the Run Is Killed](#when-the-run-is-killed)). `during` means the command may have started, not that it did: `update-core` knows it let the command start, not whether the guard had acted on that yet.

After a failure (not an interruption) the report also says `Or, keeping what the update did, fix what failed, commit, and run update-core --version <version> again: it runs the steps it did not get through.` That is the other way out: when only `nextspark prepare` failed, say on a plugin copy, the packages are already on the target and a second run finishes the update instead of answering `Already on` (see [Before Anything Changes](#before-anything-changes)).

The rollback is always the whole thing, never a list of files to put back: `pnpm install` runs lifecycle scripts (core's own `postinstall` only prints a notice, but a dependency's can run anything), and those can have written anywhere before the step stopped. Since the update only starts from a clean tree, `git reset --hard` to that commit and `git clean -fd` undo every change to tracked files and remove the untracked files and directories the run created (not a nested git repository, which `git clean` leaves unless given `-f` twice). The rest of the command depends on the project:

- **Web-mobile, run from `web/`:** it reads `git clean -fd :/`, so it cleans the whole repository and not just `web/`, removes the workspace root's `node_modules` too and installs from there: `rm -rf ../node_modules node_modules && pnpm --dir .. install --frozen-lockfile`.
- **Submodules:** when the commit has a `.gitmodules`, `git reset --hard` and `git clean` don't reach inside submodules, so the command adds `git submodule foreach --recursive git reset --hard && git submodule update --checkout --recursive` after the reset and `git submodule foreach --recursive git clean -fd` after the clean. `git submodule update --checkout` checks a submodule out again, detached, at the commit your project records for it when a script moved it to another commit or deleted its worktree; `--checkout` makes it do that also for a submodule whose `update` setting is `merge`, `rebase` or `none`. So for each checked-out submodule (nested ones included) that was on a branch when the update started, the command also has a step like `sh -c 'if test -e vendor/sub/.git && test "$(git -C vendor/sub rev-parse --quiet --verify refs/heads/main)" = <commit>; then git -C vendor/sub symbolic-ref HEAD refs/heads/main; fi'`: it puts the submodule back on that branch if the branch still points at the recorded commit, as after a script deleted the worktree. It does nothing where the submodule has no `.git`, as after a script deinitialized it, since `git -C` would then act on your project's repository. If the branch moved, say because a script committed inside the submodule, the submodule stays detached at the recorded commit and the branch is left where the script put it.
- **`--branch`:** it also switches back to the branch you were on and deletes `update/<version>` with `git update-ref -d`, which also works when the run stopped before creating it.

`node_modules` is removed and installed again rather than just installed: an install that was stopped can leave `node_modules` holding the new versions while the lockfile still names the old ones, and `pnpm install` then reports it up to date without changing anything. The install is `--frozen-lockfile`, so it installs exactly what the commit's `pnpm-lock.yaml` records. If that lockfile doesn't match the commit's `package.json` (a `^` range in `package.json` and an exact version recorded for it, say), the install fails with `ERR_PNPM_OUTDATED_LOCKFILE` instead of rewriting the lockfile: by then the files are back as the commit has them and `node_modules` is gone, and a plain `pnpm install` rebuilds it, changing the lockfile to match `package.json`.

The rollback is a POSIX shell command: run it in a shell like the ones on macOS and Linux, or Git Bash or WSL on Windows.

### When the Run Is Killed

A run killed with `SIGKILL`, or whose machine goes down, can't print the report: use the rollback it printed before its first change.

`pnpm install` and `nextspark prepare` run under a small guard process of their own, outside the terminal's process group, which kills the step's process group as soon as `update-core` exits before it is done with the step, however `update-core` ended: killed alone with `SIGKILL`, or together with the rest of the terminal's process group. It can't reach a process a lifecycle script moved out of that process group (with `setsid`, or by starting a daemon), and if the guard is killed too, nothing kills the step; the note printed before the first change says both.

The guard starts the step's process group with a shell that waits for the guard to let it go, and tells `update-core` that group's id; `update-core` lets the command start only once it has the id and no signal has come, and the shell then runs the command in its own place. So a guard that dies before `update-core` has the group's id leaves no command running: the shell exits without running it, and the report says `Failed before: pnpm install (its guard process exited (…))`. A signal that comes before the id is passed on to the waiting shell, and the command never starts.

If the guard doesn't say which process group the step runs in within 5 seconds of a signal (it normally does within milliseconds of starting), the update stops the guard, and the report says it was stopped before it started the step.

A signal that arrives once `core.version.json` is written stops nothing: the update is complete by then.

On Windows, which has no process groups, the running step and the processes under it are stopped with `taskkill /T /F`, right away rather than after 5 seconds, and the report says `taskkill` was run, not whether they stopped; processes a step leaves running after its command exits have no running parent for `taskkill /T` to find them by, and are not stopped. There is no waiting shell either: the guard starts the command at once. So if the guard dies, the step can keep running, and the report doesn't say so; if the guard doesn't tell `update-core` the step's process id within 5 seconds of a signal, the report says the step may still be running. None of the Windows paths have been run.

### When `update-core` or the Guard Is Stopped

A stopped process (`SIGSTOP`, or Ctrl-Z in the terminal for `update-core`) does nothing until it is continued, and no process can act for it, so none of the above is enforced while `update-core` or a step's guard is stopped:

- **`update-core` stopped:** the step, which runs in a process group of its own, keeps running, and so do the processes it starts: nothing kills them 5 seconds after a signal, and processes a step leaves running after its command exits aren't stopped, so they can go on writing to the project. When `update-core` is continued (`fg`, `SIGCONT`), it takes up where it was: after a signal whose 5 seconds have passed, it kills what is left of the step right away.
- **The guard stopped:** `update-core` waits for it with no limit, since the guard is what reports that the step's command exited. If `update-core` is killed meanwhile, the step keeps running until the guard is continued, which then kills it; if the guard is killed too, nothing stops the step. After a signal, `update-core` still kills the step's process group 5 seconds later and exits, but a step process that has exited can't be reaped while its guard is stopped, so it still counts as running, and the report warns that processes may still write to the project.

In either case what the report says, and whether anything still writes to the project after it, can't be relied on.

### What the Rollback Can't Restore

What the rollback restores is what git tracks as of that commit, so it can't restore:

- **Files `.gitignore` ignores that a lifecycle script overwrote or deleted.** git has no copy of them. That includes `.env` and other environment files; `node_modules/`, `.next/` and the generated registries are also ignored, but those are rebuilt by the rollback's install and by the next build. If ignored files you care about sit in the project, back them up before updating: the update doesn't refuse a tree that has them, since every project does.
- **Files you create while the update runs**, anywhere in the repository: they are untracked, and `git clean` removes them. Don't work in the project until the update has finished or you have rolled back.
- **What a script does with git itself**: commits, branches or tags it creates or moves, a branch it switches the project to, or a submodule it initializes or deinitializes (the rollback doesn't check out a submodule a script deinitialized, nor remove one a script checked out). The rollback resets files to the commit and moves submodules back to their recorded commits; it doesn't delete or move refs back, nor put the project's `HEAD` back on the branch it was on. A submodule's `HEAD` goes back on the branch it was on only if that branch still points at the commit your project records (see Submodules above).
- Anything outside the repository.

---

## Going Back After an Update Finished

The rollback above undoes a run that did not finish. Once an update has finished and been committed, going back is a different operation, and it covers the project's files only, never its database.

- **`update-core` does not downgrade.** `pnpm update-core --version <older>` stops with `<older> is older than the installed <current>. update-core doesn't downgrade: applied migrations can't be undone. Nothing was changed.`
- **A package downgrade by hand works between releases whose database schema is the same.** Set every `@nextsparkjs/*` package back to the older release in `package.json`, install, run `pnpm exec nextspark prepare` and build. Checked from `0.1.0-beta.193` to `0.1.0-beta.192`, on a project upgraded from `.192` and on one migrated from `.191`: install, prepare, `db:migrate`, build and `next start` all worked. A release that adds a migration to core has no down migration: the older release does not know the table or column it added and does not remove it. The changelog of each release says whether it adds migrations.
- **A downgrade does not undo what the newer release's migrations changed.** Migrations 030 and 031 (`0.1.0-beta.197`) stay applied: the older release starts and works on that database, but it does not know the `suspended` role, so an account suspended on `0.1.0-beta.197` can sign in again on `0.1.0-beta.196`. Before going back, restore the backup you took before `pnpm db:migrate`, or list them first (`SELECT id, email FROM users WHERE role = 'suspended';`). Unsuspending gives them access back, as the downgrade would; it is what the unsuspend action does, run it yourself: `UPDATE users SET role = 'member' WHERE role = 'suspended';`. To keep an account out, delete it or stay on `0.1.0-beta.197`. On `0.1.0-beta.196` the superadmin suspend action succeeds on this database but is not enforced.
- **`db:migrate` only moves forward.** Nothing undoes a migration that ran, and the migration history tables (`_migrations`, `_entity_migrations`, `_content_migrations`) are never rewound. To return the data to how it was before an upgrade, restore a backup of the database taken before it: take one before `db:migrate` whenever the new release brings migrations. The backup is for going back, not for an interrupted run: `db:migrate` runs each file and records it in one transaction, so a run that is killed or fails leaves the file it stopped in neither applied nor recorded, and the next run applies it once (see [One Transaction per File](../10-backend/02-migrations.md#one-transaction-per-file)). A file that starts with `-- nextspark:no-transaction` is the exception: it is recorded only after it has run.
- **`nextspark migrate` is one-way for files.** After it, a package downgrade does not bring `contents/` back: with `0.1.0-beta.191` installed again, `build` fails on the first registry step (`app/globals.css` not found). Go back with git, to the commit before migrate.

---

## Releases Published Less Than a Day Ago on pnpm 10

A project created before `0.1.0-beta.193` lists `<name>@<version>` entries under `minimumReleaseAgeExclude` in `pnpm-workspace.yaml`. On pnpm 10.16 and later, `pnpm update-core` to a release published less than 24 hours earlier then fails in its install step (`ERR_PNPM_NO_MATCHING_VERSION` or `ERR_PNPM_NO_MATURE_MATCHING_VERSION`, naming a `@nextsparkjs` package) and the update is reported as not finished. Replace those entries with the package names (`'@nextsparkjs/core'`, `'@nextsparkjs/cli'`, `'@nextsparkjs/ui'`, and any other `@nextsparkjs/*` package the project installs), commit, and run the update again, or wait until the release is a day old. pnpm 11 and 12 do not refuse it (`minimumReleaseAgeStrict: false`).

---

## Flags

### `--version <version>`

Update to a published version. A leading `v` is accepted (`v0.1.0-beta.189`). Every `@nextsparkjs` package is set to exactly that version, and the update fails (with the report above) if `pnpm install` leaves any of them at another one.

### `--latest`

Update to the version npm tags `latest` for `@nextsparkjs/core`. This is the default.

### `--branch`, `-b`

Create `update/<version>` (dots become dashes, e.g. `update/0-1-0-beta-189`) from the current commit and update there. The changes are left uncommitted for you to review and commit. If creating or switching to the branch fails, that goes through the same report and rollback as any other failure, since git may have created the branch or switched to it before failing.

### `--list`

The 20 newest published versions of `@nextsparkjs/core`, marking `latest` and the installed one.

### `--check`

Compares the installed version with `latest`.

### `--current`

The installed version of `@nextsparkjs/core`, read from `node_modules`.

Registry lookups go through `pnpm view`, so they use the registry your project's `.npmrc` sets.

---

## After a Successful Update

```
========================================
  Update Complete
========================================

  @nextsparkjs/core 0.1.0-beta.188 -> 0.1.0-beta.189
  New core migrations: 1

  Next steps:
    1. Read the upgrade notes before db:migrate and the build: node_modules/@nextsparkjs/core/CHANGELOG.md, "Upgrading from 0.1.0-beta.188"
    2. Review: git status && git diff
    3. Migrate: pnpm db:migrate
    4. Test: pnpm build && pnpm dev
    5. Commit the update, with core.version.json

  Roll back: git reset --hard 1a2b3c4d5e6f && git clean -fd && rm -rf node_modules && pnpm install --frozen-lockfile
```

`New core migrations` and the `db:migrate` step only appear when the new core brings migrations the previous one didn't have. A run that finishes an interrupted update starts with the new core already installed and can't tell which migrations are new, so it always prints the `db:migrate` step, without the count; with nothing pending, `db:migrate` changes nothing. The first step, the upgrade notes, appears only when the `CHANGELOG.md` of the core just installed has an "Upgrading from" section for the version the project started from or for one in between (every one of them is named, oldest first, when versions are skipped); a project whose core has no `CHANGELOG.md`, or none of those sections, does not see it. A run that finishes an interrupted update names the sections from the version `core.version.json` records. The step is printed by the `update-core` that is already installed, so an update to the release that introduced it (`0.1.0-beta.211`) does not show it; it shows from the update after that. If you update from an earlier release, read the "Upgrading from" sections of every release between yours and the new one yourself, in `node_modules/@nextsparkjs/core/CHANGELOG.md`, after the update and before the build.

The steps are printed in the order of this guide and of the upgrade notes: notes, backup, `pnpm db:migrate`, then build (the backup is yours to take before `db:migrate`).

When core raises the version line of a dependency your project also declares, the update raises it for core's peer dependencies (`next`, `react`, `react-dom`, and the optional ones the project declares) and for `better-auth` and `zod`, because `nextspark prepare` stops on a `next` below what core supports and a second copy of those two cannot work. The new core is only known once it is installed, so after the first `pnpm install` the update compares your declared ranges with core's, writes core's range for each of those below it, and runs `pnpm install` again before `prepare`. It never adds a dependency the project does not declare, never lowers one, and leaves `workspace:`, `catalog:`, git and tag specs alone:

```
   Raising the dependencies below what @nextsparkjs/core 0.1.0-beta.199 needs:
     better-auth ~1.6.33 -> ~1.7.7
     zod ^4.1.5 -> ^4.5.4
```

Review them in `git diff` with the rest. A range at or above core's is left as it is. Any other dependency below core's range (`stripe`, `lucide-react`, `sonner`, ...) is not written, because core uses its own copy and a major version of yours is yours to change: it is listed at the end, with the `pnpm add` that moves it. A `pnpm.overrides` entry or a `pnpm-workspace.yaml` that pins `next` wins over `package.json`, and `prepare` then fails again with no hint; `eslint-config-next` and `@better-fetch/fetch` are not dependencies of core, so they are not raised: pin `@better-fetch/fetch` yourself to the exact version the installed `better-auth` depends on (`1.3.3` from `better-auth` 1.7.13, `1.3.2` up to 1.7.12; a `~1.7.7` range installs the latest 1.7 release, so it needs `1.3.3` too). The examples above and below are the output of the update to `0.1.0-beta.199`, so they show that release's range, `~1.7.7`; an update to a release after `0.1.0-beta.211` prints `~1.7.27`, the range core needs for MCP browser sign-in (see [Better Auth 1.7.27, migration 052 and MCP browser sign-in](./07-better-auth-1-7-27-mcp-browser-sign-in.md)). This applies from `0.1.0-beta.199`: the updater that runs is the one installed in your project, so an update that starts on `0.1.0-beta.198` or earlier runs that release's updater, which neither raises nor lists them (see [Updating from 0.1.0-beta.198 or earlier](#updating-from-010-beta198-or-earlier)).

With `--no-dependency-floors` the update raises none of them, and the run ends by listing every one left below what the new core needs, with the `pnpm add` that moves them:

```
  Not moved: these dependencies in package.json are below what @nextsparkjs/core 0.1.0-beta.199 needs, and update-core did not write them (it raises only core's peer dependencies and better-auth and zod, and not with --no-dependency-floors):
    better-auth ~1.6.33 (core needs ~1.7.7)
    zod ^4.1.5 (core needs ^4.5.4)
  Move them, from this directory:
    pnpm add 'better-auth@~1.7.7' 'zod@^4.5.4'
```

With the option, the same lines are printed for the project's other workspace packages, one `pnpm add` per package and field (`--filter <name>`, or `-w` for the workspace root; a package without a name is `--filter ./<its directory>`, relative to where you run the command; `--save-peer` for a peer dependency, which pnpm also adds to `devDependencies`):

```
  Not moved: these dependencies in packages of the project's workspace are below what @nextsparkjs/core 0.1.0-beta.200 needs, ...:
    plugins/foo/package.json: next ~16.3.8 in peerDependencies (core needs ~16.4.5)
  Move them, from this directory (--save-peer also adds the package to devDependencies):
    pnpm add --filter acme-foo --save-peer 'next@~16.4.5'
```

A package that does not declare `@nextsparkjs/core` and that the project does not reach through `workspace:` or `link:` (another app of the monorepo, `mobile/`), and a package of the workspace outside the git repository, is never written, with or without the option. Its `next`, `better-auth` or `zod` below core's is listed with the `pnpm add` that moves it; its `react` is not looked at.

The comparison is between the lowest version your declared range allows and the lowest version core's `dependencies` and `peerDependencies` range allows. Nothing is printed when no dependency is below. Until you move them, the lockfile holds two copies, and code of yours that imports the package gets the older one while core uses its own.

### Updating from 0.1.0-beta.198 or earlier

`pnpm update-core` runs the updater installed in your project. An update that starts on `0.1.0-beta.198` or earlier therefore runs that release's updater, which sets the `@nextsparkjs` pins and installs but neither raises nor lists the third-party versions the new core needs, and its `nextspark prepare` stops (`NS_HOST_UNSUPPORTED_NEXT_VERSION` for `next`). Raise them yourself first, then update:

1. Read what the target needs: `pnpm view @nextsparkjs/core@<target> dependencies peerDependencies`. It declares many dependencies; the ones that stop a build or a start are the ones in the command below.
2. For `0.1.0-beta.199`, run `pnpm add next@~16.4.2 better-auth@~1.7.13 @better-fetch/fetch@1.3.3 zod@^4.5.4 @vercel/blob@^2.8.2` and `pnpm add -D eslint-config-next@~16.4.2` (a `~1.7.7` range installs the latest 1.7 release, whose Better Auth depends on `@better-fetch/fetch` 1.3.3, so this is the pair; the `0.1.0-beta.199` release notes, "Upgrading from 0.1.0-beta.198", give the same one). For `0.1.0-beta.204` or later, use `next@~16.4.5` and `eslint-config-next@~16.4.5` in those two commands instead (an earlier 16.4 patch makes `nextspark prepare` stop with `NS_HOST_UNSUPPORTED_NEXT_VERSION`). For a release after `0.1.0-beta.211`, use `better-auth@~1.7.27` in that command: core moved to that Better Auth range after `0.1.0-beta.211`, and step 1 prints what your target needs. Then commit: `update-core` starts only from a clean git tree.
3. `pnpm update-core --version <target>`.

From the target onward, later updates raise these themselves, and no manual step is needed.

### Plugin copies from 0.1.0-beta.203 or earlier

The updater of 0.1.0-beta.203 and earlier does not touch `plugins/`, so a first-party plugin copy keeps the version it was copied at, and `nextspark prepare` can stop on it (for example `NS_CONTRACTS_ENTITY_UNREADABLE` for an entity of an older `social-media-publisher`). Before `pnpm update-core --version <target>`, refresh each copy whose `plugins/<name>/package.json` names a `@nextsparkjs/plugin-*` package below the target, then commit:

```bash
pnpm exec nextspark add:plugin @nextsparkjs/plugin-<name> -v <target> --force
```

This replaces the copy, so bring back any change of yours afterwards. Use `-v`: in a CLI of 0.1.0-beta.203 or earlier, `--version` after `add:plugin` printed the CLI version and did nothing. An update that already stopped on such a copy can be finished the same way, without rolling back: refresh the copy, commit, and run `pnpm exec nextspark prepare` (an updater of 0.1.0-beta.203 or earlier answers `Already on` and does not run it); with a later updater, run `update-core` again instead.

---

## Core Version Tracking

`core.version.json` records the last update `update-core` completed:

```json
{
  "version": "0.1.0-beta.189",
  "previousVersion": "0.1.0-beta.188",
  "updatedAt": "2026-09-16T10:30:00.000Z"
}
```

A project that was never updated has none. `update-core` writes it but does not commit it: the first update leaves it untracked, so commit it with the rest of the update. It is a record, not what `update-core` goes by: the installed version is always `pnpm update-core --current`, and whether there is anything to update is decided from `package.json`, `node_modules`, `.nextspark/generation.json` and the plugin copies (see [Before Anything Changes](#before-anything-changes)).

---

## Projects on a Core Without `update-core`

If `pnpm update-core` answers `Command "update-core" not found`, the installed core predates the command. Take that one update by hand, then use `pnpm update-core` from there on:

1. Set every `@nextsparkjs/*` package in `package.json` to the new version.
2. Run `pnpm install`.
3. Run `pnpm exec nextspark prepare`. A project that still has a committed `src/app` (or `app/`) runs `pnpm exec nextspark migrate` first: see [Upgrading a 0.x project](./06-upgrade-0x-projects.md).

---

## See Also

- [Releasing a Version](./02-release-version.md) - Creating new core releases
- [Installation Guide](../02-getting-started/01-installation.md) - Initial setup
- [Deployment](../14-deployment/01-deployment-overview.md) - Production deployment strategies
