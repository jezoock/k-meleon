// The reports of the public API (api/*.api.md; npm run api, npm run check:api; scripts/api-report.mjs is the command). The
// reports are what a consumer of the published package sees: they are made from the build, from the declaration files that
// "exports" of package.json points to, never from the sources.
//
// Two tools make them. API Extractor (@microsoft/api-extractor) writes one report for each entry point: it follows the
// re-exports, sorts the names, shows the types a signature refers to without exporting them (`ae-forgotten-export`) and the
// release tags. It knows nothing of the elements: their declarations are one `Components` namespace, without the attributes.
// So api/elements.api.md is written here from the `docs-json` output of Stencil (stencil.config.ts).
//
// What this module does around API Extractor, which it has no option for:
// - the entry points are read from package.json, so that a new one gets its report and a removed one loses it;
// - API Extractor reads a copy of the declarations in which every comment is reduced to the tags of TAGS: it copies
//   `declare global` blocks verbatim, doc comments included, and a fix of the prose must not change a report;
// - in that copy, an entry point that re-exports another imports it by its package name, so that the report of the second is
//   not repeated in the first.
//
// Neither holds the global augmentations Stencil declares (`HTMLElementTagNameMap`, `HTMLKm…Element`, the JSX of
// `@stencil/core`), which API Extractor leaves out: they follow from the tags, properties and events of the elements report.
//
// No report holds a date, a version of a tool or of the package, or an absolute path: the same sources give the same bytes.

import { Extractor, ExtractorConfig } from '@microsoft/api-extractor';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import ts from 'typescript';

const require = createRequire(import.meta.url);

/** The JSDoc tags that say something to a consumer: the only part of a comment that reaches a report. */
const TAGS = ['experimental', 'deprecated', 'internal', 'alpha', 'beta', 'readonly'];
const TAG = new RegExp(`(?<=^|[\\s*])@(${TAGS.join('|')})(?![\\w-])`, 'g');

export const REPORT_SUFFIX = '.api.md';
/** The report of the elements, which is not one of an entry point. */
export const ELEMENTS = 'elements';

const toPosix = path => path.split(sep).join('/');

/** The declaration files of a folder and its subfolders, as paths relative to `root` with `/`. */
const declarationsIn = (root, folder) =>
  existsSync(join(root, folder))
    ? readdirSync(join(root, folder), { recursive: true })
        .map(file => posix.join(folder, toPosix(file)))
        .filter(file => file.endsWith('.d.ts') && !file.includes('node_modules/'))
        .sort()
    : [];

/**
 * The entry points of the package with types: `{ name, specifier, types }` (`name`: of the report; `types`: relative to
 * `root`). A pattern (`./types/*`) stands for the files of the build that match it, but for those an entry point of their own
 * names already.
 */
export const entryPoints = root => {
  const { name: packageName, exports } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const found = [];
  const add = (key, types) => {
    const specifier = posix.join(packageName, key);
    const name = key === '.' ? packageName : key.slice(2).replace(/\.js$/, '').replaceAll('/', '-');
    if (!existsSync(join(root, types))) {
      throw new Error(`"${specifier}": ${types} is missing. Build the package first (npm run build).`);
    }
    found.push({ name, specifier, types });
  };
  const typed = Object.entries(exports).filter(([, target]) => target?.types);
  for (const [key, target] of typed.filter(([key]) => !key.includes('*'))) add(key, posix.normalize(target.types));
  for (const [key, target] of typed.filter(([key]) => key.includes('*'))) {
    const [prefix, suffix] = posix.normalize(target.types).split('*');
    const files = declarationsIn(root, posix.dirname(`${prefix}*`)).filter(file => file.startsWith(prefix) && file.endsWith(suffix));
    if (!files.length) throw new Error(`"${key}": no file matches ${target.types}. Build the package first (npm run build).`);
    for (const file of files) {
      const matched = file.slice(prefix.length, file.length - suffix.length);
      if (!matched.includes('/') && !found.some(entry => entry.types === file)) add(key.replace('*', matched), file);
    }
  }
  const names = found.map(entry => entry.name);
  const twice = names.find((name, index) => name === ELEMENTS || names.indexOf(name) !== index);
  if (twice) throw new Error(`Two reports would be named ${twice}${REPORT_SUFFIX}.`);
  return found.sort((a, b) => (a.name < b.name ? -1 : 1));
};

/** A declaration file with each comment reduced to its tags of TAGS, or removed; `///` directives stay. */
export const stripComments = text => {
  const source = ts.createSourceFile('file.d.ts', text, ts.ScriptTarget.Latest, true);
  const ranges = new Map();
  const visit = node => {
    for (const range of [...(ts.getLeadingCommentRanges(text, node.pos) ?? []), ...(ts.getTrailingCommentRanges(text, node.end) ?? [])]) {
      ranges.set(range.pos, range);
    }
    // The children of a JSDoc node are inside the comment.
    node.getChildren(source).forEach(child => (child.kind === ts.SyntaxKind.JSDoc ? null : visit(child)));
  };
  visit(source);
  let out = '';
  let end = 0;
  for (const range of [...ranges.values()].sort((a, b) => a.pos - b.pos)) {
    const comment = text.slice(range.pos, range.end);
    if (comment.startsWith('///')) continue;
    const tags = comment.startsWith('/**') ? [...new Set(comment.slice(3, -2).match(TAG))] : [];
    out += text.slice(end, range.pos) + (tags.length ? `/** ${tags.sort().join(' ')} */` : '');
    end = range.end;
  }
  return out + text.slice(end);
};

/**
 * Writes what API Extractor reads into `folder`: a copy of the declarations (dist/ and loader/), comments stripped and
 * re-exports of an entry point written with the package name, with the node_modules of `root`.
 *
 * The package name itself (`import … from 'k-meleon'`, in the declarations of the other entry points) resolves to a second copy,
 * in node_modules/: API Extractor then keeps the import, as for any package, instead of following it into the report. So the
 * package.json of the first copy has no "exports", which would make TypeScript resolve the name there.
 */
const copyDeclarations = (root, folder, entries) => {
  const byTypes = new Map(entries.map(entry => [entry.types, entry]));
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const main = entries.find(entry => entry.specifier === manifest.name);
  const { name, version, exports } = manifest;
  const installed = join(folder, 'node_modules', name);
  const write = (path, content) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  for (const file of [...declarationsIn(root, 'dist'), ...declarationsIn(root, 'loader')]) {
    let text = stripComments(readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n'));
    const entry = byTypes.get(file);
    if (entry) {
      text = text.replace(/(\bfrom\s+)(['"])(\.[^'"]*)\2/g, (whole, from, quote, path) => {
        const target = posix.join(posix.dirname(file), path);
        const other = byTypes.get(`${target}.d.ts`) ?? byTypes.get(`${target}/index.d.ts`);
        if (other) return `${from}${quote}${other.specifier}${quote}`;
        // The declarations of a custom element module (`k-meleon/components/<tag>.js`) import `Components` from the file
        // Stencil writes, which is no entry point: the main one exports it.
        return main && entry.specifier.includes('/components/') && target === 'dist/types/components' ? `${from}${quote}${main.specifier}${quote}` : whole;
      });
    }
    write(join(folder, file), text);
    write(join(installed, file), text);
  }
  write(join(folder, 'package.json'), JSON.stringify({ name, version }));
  write(join(installed, 'package.json'), JSON.stringify({ name, version, exports }));
  const modules = join(root, 'node_modules');
  for (const dependency of existsSync(modules) ? readdirSync(modules) : []) {
    if (dependency !== name && !dependency.startsWith('.')) symlinkSync(join(modules, dependency), join(folder, 'node_modules', dependency), 'junction');
  }
};

const header = title => `# ${title}\n\nGenerated by \`npm run api\`: do not edit. A change of this file is a change of the public API.\n`;

/** The report of API Extractor without what does not describe the API. */
const tidy = (report, specifier, version) => {
  const code = report
    // A constant that is the version of the package (`VERSION`) changes with every release, not with the API.
    .replaceAll(` = "${version}";`, ': "<version of package.json>";')
    .slice(report.indexOf('```ts\n') + 6, report.lastIndexOf('\n```'))
    .replace(/^[ \t]*\/\/ \(undocumented\)\n/gm, '')
    .replace(/^([ \t]*\/\/.*?) \(undocumented\)$/gm, '$1')
    .replace(/^([ \t]*\/\/) @public\n/gm, '')
    .replace(/^([ \t]*\/\/) @public /gm, '$1 ')
    .replace(/^\/\/ \(No @packageDocumentation comment for this package\)\n?/gm, '')
    // What API Extractor could not say next to a declaration, at its end: without the line and column, which move with any edit.
    .replace(/^(\/\/ \S+?\.d\.ts):\d+:\d+ - /gm, '$1: ')
    // The empty lines the comments left inside the declarations.
    .replace(/\n(?:[ \t]*\n)+(?=[ \t}])/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return `${header(`Public API of \`${specifier}\``)}\n\`\`\`ts\n${code}\n\`\`\`\n`;
};

/** Runs API Extractor on one entry point of the copy in `folder`; the text of its report. */
const extract = (folder, root, { name, specifier, types }) => {
  const out = join(folder, '.report');
  const config = ExtractorConfig.prepare({
    configObject: {
      projectFolder: folder,
      mainEntryPointFilePath: join(folder, types),
      newlineKind: 'lf',
      compiler: {
        overrideTsconfig: {
          compilerOptions: { target: 'es2022', lib: ['es2022', 'dom'], module: 'esnext', moduleResolution: 'bundler', strict: true, types: [] },
          files: [join(folder, types)],
        },
      },
      apiReport: {
        enabled: true,
        reportFolder: out,
        reportTempFolder: join(out, 'temp'),
        reportFileName: name,
        tagsToReport: { '@experimental': true, '@deprecated': true, '@readonly': true },
      },
      docModel: { enabled: false },
      dtsRollup: { enabled: false },
      tsdocMetadata: { enabled: false },
      messages: {
        compilerMessageReporting: { default: { logLevel: 'warning' } },
        extractorMessageReporting: {
          default: { logLevel: 'warning' },
          'ae-missing-release-tag': { logLevel: 'none' },
          'ae-undocumented': { logLevel: 'none' },
          // Said in the report, where the next change of it shows.
          'ae-forgotten-export': { logLevel: 'warning', addToApiReportFile: true },
        },
        tsdocMessageReporting: { default: { logLevel: 'none' } },
      },
    },
    configObjectFullPath: join(folder, 'api-extractor.json'),
    packageJsonFullPath: join(folder, 'package.json'),
  });
  // A warning means the report may be wrong (a type that did not resolve becomes `any`): none is let through.
  const problems = [];
  const result = Extractor.invoke(config, {
    localBuild: true,
    typescriptCompilerFolder: existsSync(join(root, 'node_modules/typescript')) ? join(root, 'node_modules/typescript') : dirname(require.resolve('typescript/package.json')),
    messageCallback: message => {
      message.handled = true;
      if ((message.logLevel === 'error' || message.logLevel === 'warning') && message.messageId !== 'console-api-report-created') {
        problems.push(`${message.messageId}: ${message.text}`);
      }
    },
  });
  if (!result.succeeded || problems.length) throw new Error(`API Extractor on "${specifier}":\n${problems.join('\n')}`);
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  return tidy(readFileSync(join(out, `${name}${REPORT_SUFFIX}`), 'utf8').replaceAll('\r\n', '\n'), specifier, version);
};

const oneLine = text => text.replace(/\s*\n\s*/g, ' ');
const byName = key => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
/** The tags of TAGS on an item of the `docs-json` output, as a comment line above it. */
const marks = item => {
  const tags = TAGS.filter(tag => item.docsTags?.some(({ name }) => name === tag) || (tag === 'deprecated' && item.deprecation !== undefined));
  return tags.length ? [`// ${tags.map(tag => `@${tag}`).join(' ')}`] : [];
};

/** api/elements.api.md, from the `docs-json` output of Stencil. */
export const elementsReport = docs => {
  const sections = [...docs.components].sort(byName('tag')).map(component => {
    const block = (title, items, line) => [
      `### ${title}`,
      '',
      ...(items.length ? ['```ts', ...[...items].sort(byName(items[0].event ? 'event' : 'name')).flatMap(item => [...marks(item), oneLine(line(item))]), '```'] : ['None.']),
      '',
    ];
    const property = prop => {
      const facts = [
        prop.attr ? `attribute: ${prop.attr}` : 'no attribute',
        prop.reflectToAttr && 'reflected',
        prop.mutable && 'mutable',
        prop.required && 'required',
        prop.default !== undefined && `default: ${prop.default}`,
      ];
      return `${prop.name}${prop.optional ? '?' : ''}: ${prop.complexType?.original ?? prop.type}; // ${facts.filter(Boolean).join(', ')}`;
    };
    const flags = event => ['bubbles', 'composed', 'cancelable'].filter(flag => event[flag]).join(', ') || 'none';
    return [
      `## \`<${component.tag}>\``,
      '',
      ...(marks(component).length ? [`Tags: ${marks(component)[0].slice(3)}`, ''] : []),
      ...block('Properties', component.props, property),
      ...block('Methods', component.methods, method => `${method.complexType ? `${method.name}${method.complexType.signature}` : method.signature};`),
      ...block('Events', component.events, event => `${event.event}: CustomEvent<${event.complexType?.original ?? event.detail}>; // ${flags(event)}`),
      ...block('Slots', component.slots ?? [], slot => slot.name || '(default)'),
      ...block('Parts', component.parts ?? [], part => part.name),
      ...block('CSS custom properties', component.styles ?? [], style => style.name),
    ].join('\n');
  });
  return `${header('Public API of the elements')}\n${sections.join('\n').trimEnd()}\n`;
};

/**
 * Writes every report of the built package in `root` into `outDir`, which holds no other report afterwards. `docs`: the
 * `docs-json` file of Stencil.
 */
export const generateReports = ({ root, outDir, docs = join(root, '.stencil/api-docs.json') }) => {
  const entries = entryPoints(root);
  if (!existsSync(docs)) throw new Error(`${toPosix(relative(root, docs))} is missing. Build the package first (npm run build).`);
  const folder = mkdtempSync(join(tmpdir(), 'k-meleon-api-'));
  try {
    copyDeclarations(root, folder, entries);
    const reports = new Map(entries.map(entry => [`${entry.name}${REPORT_SUFFIX}`, extract(folder, root, entry)]));
    reports.set(`${ELEMENTS}${REPORT_SUFFIX}`, elementsReport(JSON.parse(readFileSync(docs, 'utf8'))));
    mkdirSync(outDir, { recursive: true });
    for (const file of reportsIn(outDir)) if (!reports.has(file)) rmSync(join(outDir, file));
    for (const [file, report] of reports) writeFileSync(join(resolve(outDir), file), report);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const reportsIn = folder => (existsSync(folder) ? readdirSync(folder).filter(file => file.endsWith(REPORT_SUFFIX)).sort() : []);

/**
 * The differences between the committed reports and the generated ones: `{ file, kind }`, `kind` being `missing` (generated,
 * not committed), `gone` (committed for an entry point that is no more) or `changed`. Line endings do not count.
 */
export const compareReports = (committed, generated) => {
  const before = reportsIn(committed);
  const after = reportsIn(generated);
  const read = (folder, file) => readFileSync(join(folder, file), 'utf8').replaceAll('\r\n', '\n');
  return [...new Set([...before, ...after])].sort().flatMap(file => {
    if (!before.includes(file)) return [{ file, kind: 'missing' }];
    if (!after.includes(file)) return [{ file, kind: 'gone' }];
    return read(committed, file) === read(generated, file) ? [] : [{ file, kind: 'changed' }];
  });
};
