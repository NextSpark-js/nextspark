# Plugin starter

> Plugins are experimental. See the [plugin system guide](../../docs/08-plugin-system/01-introduction.md).

`starter/` is the template that scaffolds a new local plugin in `plugins/<name>/` of a project:

```bash
node node_modules/@nextsparkjs/core/scripts/create-plugin.mjs <name>
```

List the plugin by name in `plugins` in `nextspark.config.ts`, then run `pnpm exec nextspark prepare` to build the registries. A plugin listed there whose folder is missing stops `prepare` with an error.
