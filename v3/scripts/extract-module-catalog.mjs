import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { format, resolveConfig } from 'prettier';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const universal = resolve(
  root,
  existsSync(resolve(root, 'apps/universal/package.json'))
    ? 'apps/universal'
    : 'v3/universal',
);
const paths = {
  modules: 'apps/business-app/src/app/api/mobile/modules/route.ts',
  editor: 'apps/business-app/src/app/api/mobile/editor/route.ts',
  fields: 'apps/business-app/src/lib/mobile-fields.ts',
  navigation:
    'apps/business-app/src/app/dashboard/owner-workspace-navigation.ts',
};

export function parseSource(text, path = 'source.ts') {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
}

function propertyName(node) {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : null;
}

function variable(source, name) {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const found = statement.declarationList.declarations.find(
      (item) => ts.isIdentifier(item.name) && item.name.text === name,
    );
    if (found?.initializer) return found.initializer;
  }
  throw new Error(`Missing canonical variable: ${name}`);
}

function properties(node) {
  if (!ts.isObjectLiteralExpression(node))
    throw new Error('Expected an explicit canonical object literal');
  return node.properties.map((entry) => {
    if (ts.isShorthandPropertyAssignment(entry))
      return [entry.name.text, entry.name];
    if (!ts.isPropertyAssignment(entry))
      throw new Error('Canonical object cannot contain unresolved spreads');
    const key = propertyName(entry.name);
    if (!key) throw new Error('Canonical object has a dynamic key');
    return [key, entry.initializer];
  });
}

function string(node) {
  if (!node || !ts.isStringLiteral(node))
    throw new Error('Expected an explicit canonical string');
  return node.text;
}

function findCall(node, name) {
  let result = null;
  const visit = (entry) => {
    if (
      !result &&
      ts.isCallExpression(entry) &&
      ts.isPropertyAccessExpression(entry.expression) &&
      entry.expression.name.text === name
    ) {
      result = entry;
      return;
    }
    if (!result) ts.forEachChild(entry, visit);
  };
  visit(node);
  return result;
}

export function extractModuleRoutes(source) {
  return Object.fromEntries(
    properties(variable(source, 'routes')).map(([key, value]) => [
      key,
      string(value),
    ]),
  );
}

export function extractEditorKinds(source) {
  const envelope = variable(source, 'envelope');
  const object = findCall(envelope, 'object');
  if (!object?.arguments[0]) throw new Error('Missing editor envelope');
  const kind = properties(object.arguments[0]).find(([key]) => key === 'kind');
  const values = kind && findCall(kind[1], 'enum')?.arguments[0];
  if (!values || !ts.isArrayLiteralExpression(values))
    throw new Error('Missing explicit editor kind list');
  return values.elements.map(string);
}

export function extractSimpleEditors(source) {
  return properties(variable(source, 'editors')).map(([entity, node]) => {
    const data = new Map(properties(node));
    const schema = data.get('schema');
    if (!schema) throw new Error(`Missing schema: ${entity}`);
    const shape = findCall(schema, 'object')?.arguments[0];
    return {
      entity,
      section: string(data.get('section')),
      permission: string(data.get('permission')),
      moduleKey: string(data.get('moduleKey')),
      // Field names are discovery metadata, not a replacement validation schema.
      fields: shape ? properties(shape).map(([key]) => key) : [],
      fieldDefinitions: shape
        ? properties(shape).map(([key, field]) =>
            simpleField(source, key, field),
          )
        : [],
      dynamicFields: !shape,
      schemaSource: schema.getText(source),
    };
  });
}

function simpleField(source, key, node) {
  if (ts.isIdentifier(node)) node = variable(source, node.text);
  const text = node.getText(source);
  const date = /z\.iso\.date\(/.test(text);
  const integer = /validity_days/.test(key);
  const optional =
    Boolean(findCall(node, 'optional')) || /z\.literal\(''\)/.test(text);
  const min = findCall(node, 'min')?.arguments[0];
  const nonempty = Boolean(
    min && ts.isNumericLiteral(min) && Number(min.text) > 0,
  );
  return {
    key,
    label: key
      .replaceAll('_', ' ')
      .replace(/^\w/, (letter) => letter.toUpperCase()),
    type: date
      ? 'date'
      : integer
        ? 'integer'
        : /notes|description/.test(key)
          ? 'textarea'
          : 'text',
    required:
      !optional && (nonempty || date || Boolean(findCall(node, 'regex'))),
  };
}

export function extractNavigationLabels(source) {
  const labels = {};
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const entries = new Map(
        node.properties.flatMap((entry) =>
          ts.isPropertyAssignment(entry) && propertyName(entry.name)
            ? [[propertyName(entry.name), entry.initializer]]
            : [],
        ),
      );
      const label = entries.get('label');
      const href = entries.get('href');
      if (
        label &&
        href &&
        ts.isStringLiteral(label) &&
        ts.isStringLiteral(href)
      )
        labels[href.text] ??= label.text;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return labels;
}

export function extractServerActions(source) {
  const server = source.statements.some(
    (entry) =>
      ts.isExpressionStatement(entry) &&
      ts.isStringLiteral(entry.expression) &&
      entry.expression.text === 'use server',
  );
  if (!server) return [];
  const actions = [];
  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      // Re-exports have export syntax, but no Export modifier in the TS AST.
      actions.push({
        name: statement.getText(source),
        asynchronous: null,
        line:
          source.getLineAndCharacterOfPosition(statement.getStart()).line + 1,
      });
      continue;
    }
    const flags = ts.getCombinedModifierFlags(statement);
    if (!(flags & ts.ModifierFlags.Export)) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      actions.push({
        name: statement.name.text,
        asynchronous: Boolean(flags & ts.ModifierFlags.Async),
        line:
          source.getLineAndCharacterOfPosition(statement.getStart()).line + 1,
      });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const initializer = declaration.initializer;
        actions.push({
          name: declaration.name.text,
          asynchronous: Boolean(
            initializer &&
            ts.getCombinedModifierFlags(initializer) & ts.ModifierFlags.Async,
          ),
          line:
            source.getLineAndCharacterOfPosition(declaration.getStart()).line +
            1,
        });
      }
    }
  }
  return actions;
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

function read(path) {
  const text = readFileSync(resolve(root, path), 'utf8');
  return { path, text, source: parseSource(text, path), sha256: digest(text) };
}

function reportInventoryDifference(path, content) {
  let temporary;
  try {
    temporary = mkdtempSync(resolve(tmpdir(), 'business-os-v3-inventory-'));
    const preview = resolve(temporary, 'generated.txt');
    writeFileSync(preview, content);
    const label = relative(root, path);
    const difference = spawnSync(
      'diff',
      ['-u', '--label', 'a/' + label, '--label', 'b/' + label, path, preview],
      { encoding: 'utf8', timeout: 10_000, maxBuffer: 1024 * 1024 },
    );
    if (difference.status === 1 && typeof difference.stdout === 'string')
      process.stderr.write(difference.stdout);
    else process.stderr.write('Generated inventory diff unavailable.\n');
  } catch {
    process.stderr.write('Generated inventory diff unavailable.\n');
  } finally {
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}

export function writeOrCheck(path, content, check) {
  if (check) {
    if (readFileSync(path, 'utf8') !== content) {
      reportInventoryDifference(path, content);
      throw new Error(`Stale generated inventory: ${relative(root, path)}`);
    }
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export async function generate(check = false) {
  const sources = Object.fromEntries(
    Object.entries(paths).map(([name, path]) => [name, read(path)]),
  );
  const moduleRoutes = extractModuleRoutes(sources.modules.source);
  const editorKinds = extractEditorKinds(sources.editor.source);
  const simpleEditors = extractSimpleEditors(sources.fields.source);
  const navigationLabels = extractNavigationLabels(sources.navigation.source);
  const appRoot = resolve(root, 'apps/business-app/src/app');
  const files = walk(appRoot).filter((path) => /\.[cm]?tsx?$/.test(path));
  const routes = [];
  const actions = [];
  for (const path of files) {
    const sourcePath = relative(root, path);
    const text = readFileSync(path, 'utf8');
    if (/(?:^|\/)(?:page|route)\.tsx?$/.test(path)) {
      const route =
        '/' +
        relative(appRoot, dirname(path))
          .split('/')
          .filter((part) => part && !/^\(.*\)$/.test(part))
          .join('/');
      routes.push({
        route,
        source: sourcePath,
        kind: /\/page\.tsx?$/.test(path) ? 'screen' : 'handler',
        sha256: digest(text),
        migration: 'unverified',
        actionParity: 'pending',
      });
    }
    if (!text.includes('use server')) continue;
    for (const action of extractServerActions(parseSource(text, sourcePath)))
      actions.push({
        ...action,
        source: sourcePath,
        sha256: digest(text),
        reachability: 'requires-review',
        universalImplementation: 'pending',
      });
  }
  routes.sort((a, b) => a.source.localeCompare(b.source));
  actions.sort((a, b) => a.source.localeCompare(b.source) || a.line - b.line);
  const metadata = {
    moduleRoutes,
    editorKinds,
    simpleEditors,
    navigationLabels,
  };
  const inventory = {
    version: 1,
    sourceDigest: digest(
      JSON.stringify({
        sources: Object.values(sources).map(({ path, sha256 }) => ({
          path,
          sha256,
        })),
        routes: routes.map(({ source, sha256 }) => ({ source, sha256 })),
        actions: actions.map(({ source, name, sha256 }) => ({
          source,
          name,
          sha256,
        })),
      }),
    ),
    scope:
      'Every current Business app Next route file and explicit export in files with a use-server directive, plus registered mobile module/editor contracts. Dynamic UI event reachability, permissions and behavior require separate verification; no route or action is declared migrated by this inventory.',
    sources: Object.values(sources).map(({ path, sha256 }) => ({
      path,
      sha256,
    })),
    totals: {
      moduleFeeds: Object.keys(moduleRoutes).length,
      editorKinds: editorKinds.length,
      simpleEditors: simpleEditors.length,
      screens: routes.filter((route) => route.kind === 'screen').length,
      routeHandlers: routes.filter((route) => route.kind === 'handler').length,
      exportedServerActions: actions.length,
    },
    ...metadata,
    routes,
    actions,
  };
  const code =
    '// Generated from canonical server metadata. Run node v3/scripts/extract-module-catalog.mjs.\n' +
    '// Describes contracts only; this is neither an authorization grant nor production parity evidence.\n' +
    `export const canonicalModuleMetadata = ${JSON.stringify(metadata, null, 2)} as const;\n`;
  const codePath = resolve(
    universal,
    'src/domain/module-metadata.generated.ts',
  );
  const inventoryPath = resolve(root, 'v3/module-parity.json');
  writeOrCheck(
    codePath,
    await format(code, {
      ...(await resolveConfig(codePath)),
      filepath: codePath,
    }),
    check,
  );
  writeOrCheck(
    inventoryPath,
    await format(JSON.stringify(inventory), {
      ...(await resolveConfig(inventoryPath)),
      filepath: inventoryPath,
    }),
    check,
  );
  return inventory.totals;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(JSON.stringify(await generate(process.argv.includes('--check'))));
