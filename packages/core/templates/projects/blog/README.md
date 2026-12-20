# Blog Theme

## Uso

Este template se copia una sola vez al crear el proyecto; después todos sus archivos son del proyecto:

```bash
pnpm dlx create-nextspark-app@latest mi-proyecto --theme blog
cd mi-proyecto
pnpm dev
```

`pnpm dev` genera `src/app` y los registries (`pnpm build:registries` lo hace sin arrancar el servidor).

## Funcionalidades

### Componentes

```
components/
├── editor/                  # Editor de contenido e imagen destacada
└── public/                  # Componentes del blog público
```

### Templates Override

```
templates/
└── templates/dashboard/(main)/posts/
    └── page.tsx             # Lista de posts con toolbar
```

## Usuario de Prueba

| Email | Password | Rol |
|-------|----------|-----|
| blogger@nextspark.dev | Testing1234 | owner |

## Registro y primer dueño

El registro viene en `invitation-only` (`auth.registration.mode` de `config/app.config.ts`): cada cuenta tiene su propio equipo y puede publicar en el sitio público, así que no se abre sola. La primera cuenta no necesita invitación: mientras no exista ningún equipo (una base de producción no trae datos de ejemplo), el primer registro crea al dueño y su equipo. Después el registro queda cerrado: este template usa el modo de equipos `single-user`, que no tiene invitaciones. Para sumar autores, pon `mode: 'open'` mientras se registran (hace falta un rebuild, el valor va en el build del cliente) y vuelve a `invitation-only`; o crea el proyecto con `--teams single-tenant`, que sí tiene invitaciones. En desarrollo, los autores de ejemplo se usan con el dev keyring (`config/dev.config.ts`). Para que cualquiera pueda registrarse y publicar, pon `mode: 'open'`.

## Slug único y RSS

- El slug de un post es único en todo el sitio (migración `008_posts_unique_slug.sql`); la API responde 409 si ya existe.
- `/feed.xml` es el feed RSS de los posts publicados cuya fecha ya llegó (la regla del sitemap); `layout.tsx` de `(public)` lo anuncia con `<link rel="alternate">`.

## Modo

- **Teams Mode**: `single-user`
- Sin colaboración
- Sin team switcher

