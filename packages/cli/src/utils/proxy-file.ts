import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { isPreviousTemplate, type PreviousTemplates } from './previous-templates.js';

/**
 * Write the request-interception file under the name the project's Next.js
 * actually looks for.
 *
 * Next 16 renamed `middleware.ts` to `proxy.ts`. Copying the template under its
 * own name is right for 16 and silently wrong for 15, whose loader only knows
 * `middleware` (MIDDLEWARE_FILENAME): the file lands in the project, nothing
 * ever loads it, and the app runs with no route protection and none of the
 * `x-user-id` / `x-pathname` headers downstream layouts read. Nothing fails —
 * which is what makes it worth spelling out here.
 *
 * The template exports `proxy` (re-exported from @nextsparkjs/core/proxy since
 * the template became a facade; a function before that); Next 15 expects it to
 * be called `middleware`, so the export is renamed along with the file.
 */

/** What Next calls this file, per major version. */
export function proxyFileNameFor(nextMajor: number | null): 'proxy.ts' | 'middleware.ts' {
  // Unknown version: keep the template's own name rather than rewriting it.
  if (nextMajor === null) return 'proxy.ts';
  return nextMajor >= 16 ? 'proxy.ts' : 'middleware.ts';
}

/** Rename the exported function to match the file Next will load. */
export function adaptProxySource(source: string, fileName: string): string {
  if (fileName !== 'middleware.ts') return source;

  return source
    .replace(/export\s+async\s+function\s+proxy\s*\(/, 'export async function middleware(')
    .replace(/export\s+function\s+proxy\s*\(/, 'export function middleware(')
    .replace(/export\s*\{\s*proxy\s*\}/, 'export { proxy as middleware }');
}

/**
 * The comment the proxy.ts template opened with in 0.1.0-beta.189, the one
 * release that marked it this way, and so every file generated from it:
 * `/**`, then ` * @nextspark-generated` on the next line. The bare tag counts
 * only there. Anywhere else in a file it is text in the project's own code.
 */
const PUBLISHED_TAG_HEADER = /^\/\*\*\r?\n \* @nextspark-generated\r?\n/;

/**
 * Whether a file in the project is NextSpark's to replace, judged the way
 * releases before the generated tag with a hash marked it.
 *
 * `middleware.ts` is the conventional Next file name, so a project may well
 * have its own there. Overwriting or deleting it is silent code loss, and this
 * ran unattended (core's postinstall called `sync:app --force`, removed in beta.192);
 * the wizard and `migrate` still replace only what they can prove is theirs.
 */
export function isGeneratedProxySource(existing: string, source: string, previous: PreviousTemplates = {}): boolean {
  if (PUBLISHED_TAG_HEADER.test(existing)) return true;

  // A file from a release that predates the tag: only recognisable by being
  // exactly what that template, or an earlier one the installed core lists, produced.
  return existing === adaptProxySource(source, 'proxy.ts')
    || existing === adaptProxySource(source, 'middleware.ts')
    || isPreviousTemplate('proxy.ts', existing, previous);
}

export type ProxyFileName = 'proxy.ts' | 'middleware.ts';
export type ProxyDirectory = '' | 'src';

/** Next resolves the convention beside src/app or src/pages when either exists. */
export function proxyDirectoryFor(projectRoot: string): ProxyDirectory {
  return existsSync(join(projectRoot, 'src', 'app')) || existsSync(join(projectRoot, 'src', 'pages'))
    ? 'src'
    : '';
}

/** Path from the project root to the request-interception file Next loads. */
export function proxyPath(directory: ProxyDirectory, fileName: ProxyFileName): string {
  return directory ? `${directory}/${fileName}` : fileName;
}

export interface ProxyFilePlan {
  /** The file name that Next will load for this project. */
  fileName: ProxyFileName;
  /** What to write under that name, or null when the project's own file stays. */
  content: string | null;
  /** The other spelling, when the project has it and it is ours to remove. */
  remove: ProxyFileName | null;
  /** Files left alone because their content is not ours to replace. */
  preserved: ProxyFileName[];
}

/**
 * Decide what the project's request-interception file becomes: the template
 * under the name the project's Next loads, with the other spelling removed so a
 * project that changed Next major does not end up with both. A file that is not
 * ours stays where it is and is listed in `preserved`, so the caller can say so.
 *
 * @param source - The template's proxy.ts.
 * @param nextMajor - The project's Next major version, or null when unknown.
 * @param existing - The project's current proxy.ts and middleware.ts, when present.
 * @param previous - The earlier templates the installed core lists (readPreviousTemplates), replaced like the current one.
 */
export function planProxyFile(
  source: string,
  nextMajor: number | null,
  existing: Partial<Record<ProxyFileName, string>>,
  previous: PreviousTemplates = {}
): ProxyFilePlan {
  const fileName = proxyFileNameFor(nextMajor);
  const preserved: ProxyFileName[] = [];

  const current = existing[fileName];
  const targetIsOurs = current === undefined || isGeneratedProxySource(current, source, previous);
  if (!targetIsOurs) preserved.push(fileName);

  const stale: ProxyFileName = fileName === 'proxy.ts' ? 'middleware.ts' : 'proxy.ts';
  const staleContent = existing[stale];
  let remove: ProxyFileName | null = null;
  if (staleContent !== undefined) {
    if (isGeneratedProxySource(staleContent, source, previous)) {
      remove = stale;
    } else {
      preserved.push(stale);
    }
  }

  return { fileName, content: targetIsOurs ? adaptProxySource(source, fileName) : null, remove, preserved };
}

/**
 * The proxy a NEW project is given: the template with `rejectUnknownRootFiles` on, so a URL with a file extension that
 * nothing serves (/wp-login.php, /meta.json) answers 404. Only the wizard applies this. The template itself stays the
 * plain facade: `nextspark prepare` and `migrate` replace an unchanged copy of an earlier template with it, and an
 * existing project must not get the option that way.
 */
export function withRejectUnknownRootFiles(source: string): string {
  return source.replace(
    /export\s*\{\s*proxy(\s+as\s+middleware)?\s*\}\s*from\s*'@nextsparkjs\/core\/proxy'\r?\n/,
    (_match, renamed) => [
      "import { createProxy } from '@nextsparkjs/core/proxy'",
      '',
      '// rejectUnknownRootFiles: a URL with a file extension that no file of public/ and no route serves',
      '// (/wp-login.php, /meta.json) answers 404 instead of the not-found page with a 200. The files are',
      '// listed when you build, so a file added to public/ afterwards needs another build. Delete the',
      '// option to turn it off. (/.env and .html are not covered.)',
      `export const ${renamed ? 'middleware' : 'proxy'} = createProxy({ rejectUnknownRootFiles: true })`,
      '',
    ].join('\n'),
  );
}
