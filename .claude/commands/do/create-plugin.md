---
description: "Create a new plugin"
---

# do:create-plugin

**Plugin Name:** {{{ input }}}

---

## MANDATORY: Read Skills First

Read these skills completely before proceeding:

1. `.claude/skills/create-plugin/SKILL.md` - Plugin creation
2. `.claude/skills/plugins/SKILL.md` - Plugin system overview

---

## Plugin Scaffold Command

```bash
node node_modules/@nextsparkjs/core/scripts/create-plugin.mjs {plugin-name} --complexity {utility|service|full}
```

---

## Plugin Structure

```
plugins/{plugin-name}/
├── plugin.config.ts      # Plugin configuration
├── package.json          # Plugin metadata
├── README.md             # Documentation
├── lib/                  # Plugin logic
├── components/           # UI components (if any)
├── entities/             # Entities (if any)
└── migrations/           # Migrations (if any)
```

---

## After Creation

1. Register plugin in test theme
2. Rebuild registry:
   ```bash
   pnpm build:registries
   ```
3. Verify plugin appears in PLUGIN_REGISTRY

---

## Verification

Use the checklist from `create-plugin/SKILL.md` to verify compliance.
