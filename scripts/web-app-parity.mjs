/**
 * The web and the app are one product (CLAUDE.md, "One product, two screens").
 *
 *   npm run parity            what one side calls and the other does not
 *   npm run parity -- --all   the same, with the reasoned exceptions listed
 *
 * It reads every API route in apps/web, then every place each client calls one.
 * A route only one side calls is a missing feature, unless
 * scripts/web-app-parity.json says why. It exits 1 on a gap, and on an
 * exception that is no longer needed.
 *
 * It sees calls, not buttons: a screen that reads a field and never shows it
 * still passes. docs/WEB_APP_PARITY.md is the list a person checked.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = path.resolve(import.meta.dirname, "..");
const apiDir = path.join(root, "apps/web/src/app/api/v1");
const allowed = JSON.parse(fs.readFileSync(path.join(root, "scripts/web-app-parity.json"), "utf8"));
/** Stands for a `${…}` inside a path. */
const HOLE = "\u0001";
const VERBS = "GET|POST|PUT|PATCH|DELETE";

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec|d)\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function readRoutes() {
  return walk(apiDir)
    .filter((file) => path.basename(file) === "route.ts")
    .flatMap((file) => {
      const source = fs.readFileSync(file, "utf8");
      const verbs = new Set([...source.matchAll(new RegExp(`export\\s+(?:async\\s+)?(?:function|const)\\s+(${VERBS})\\b`, "g"))].map((m) => m[1]));
      for (const block of source.matchAll(/export\s*\{([^}]*)\}/g)) {
        for (const verb of block[1].matchAll(new RegExp(`\\b(${VERBS})\\b`, "g"))) verbs.add(verb[1]);
      }
      const url = `/${path.relative(apiDir, path.dirname(file)).replaceAll("\\", "/")}`
        .replace(/\/\([^)]*\)/g, "")
        .replace(/\[\.\.\.[^\]]+\]/g, ":rest")
        .replace(/\[[^\]]+\]/g, ":id");
      return [...verbs].map((verb) => ({ url, verb }));
    });
}

const literal = (node) =>
  ts.isStringLiteralLike(node)
    ? node.text
    : ts.isTemplateExpression(node)
      ? node.head.text + node.templateSpans.map((span) => HOLE + span.literal.text).join("")
      : null;
const isPath = (text) => text !== null && new RegExp(`^(?:${HOLE}?/[a-z]|${HOLE}/${HOLE})`).test(text);

/** Every path-shaped string under a node: a helper may choose between two. */
function pathsIn(node, out = []) {
  const text = literal(node);
  if (isPath(text)) out.push(text);
  else ts.forEachChild(node, (child) => void pathsIn(child, out));
  return out;
}

const bare = (node) => {
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
  return node;
};

function readCalls(dir, skip) {
  const files = walk(dir).filter((file) => !skip || !file.startsWith(skip));
  const trees = new Map(files.map((file) => [file, ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true)]));
  /** `BASE`, `endpoints.rooms` or `base()` to the paths it can stand for; the same file wins. */
  const named = new Map();
  const aliases = [];
  const learn = (file, name, paths) => {
    if (!paths.length) return;
    for (const key of [`${file}|${name}`, name]) named.set(key, [...new Set([...(named.get(key) ?? []), ...paths])]);
  };

  function lookup(file, expression) {
    const name = expression.replace(/\(.*$/s, "").replace(/\s/g, "");
    return named.get(`${file}|${name}`) ?? named.get(name);
  }

  function learnValue(file, tree, name, value) {
    if (!value) return;
    if (ts.isObjectLiteralExpression(value)) {
      for (const property of value.properties) {
        const body = property.initializer ?? property.body;
        if (body) learn(file, `${name}.${property.name.getText(tree)}`, pathsIn(body));
      }
    } else if (ts.isTemplateExpression(value) && literal(value).startsWith(HOLE)) {
      aliases.push([file, name, value.templateSpans[0].expression.getText(tree), literal(value).slice(1)]);
    } else if (literal(value) !== null || ts.isArrowFunction(value) || ts.isConditionalExpression(value)) learn(file, name, pathsIn(value));
    else if (ts.isPropertyAccessExpression(value) || ts.isIdentifier(value)) aliases.push([file, name, value.getText(tree)]);
  }

  for (const [file, tree] of trees) {
    const visit = (node) => {
      if (ts.isFunctionDeclaration(node) && node.name && node.body && node.body.getText(tree).length < 400) {
        learn(file, node.name.text, pathsIn(node.body));
      } else if (ts.isVariableDeclaration(node) || ts.isBindingElement(node)) learnValue(file, tree, node.name.getText(tree), bare(node.initializer));
      // `<Panel endpoint="/api/v1/…">`: the panel's own `${endpoint}` stands for it.
      else if (ts.isJsxAttribute(node) && node.initializer) {
        learnValue(file, tree, node.name.getText(tree), bare(ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer));
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  // A name made from another name (`const base = `${ENDPOINT}/files``), which may itself be one.
  for (let round = 0; round < 3; round += 1) {
    for (const [file, name, target, rest] of aliases) learn(file, name, (lookup(file, target) ?? []).map((start) => (rest ? start.split("?")[0] + rest : start)));
  }

  const calls = [];
  for (const [file, tree] of trees) {
    const visit = (node) => {
      const text = literal(node);
      if (isPath(text) && !ts.isImportDeclaration(node.parent)) {
        const starts =
          text.startsWith(HOLE) && ts.isTemplateExpression(node)
            ? lookup(file, node.templateSpans[0].expression.getText(tree))?.map((start) => start.split("?")[0] + text.slice(1))
            : null;
        for (const url of starts ?? [text]) {
          calls.push({
            open: url.startsWith(HOLE),
            url: url.replace(new RegExp(`^${HOLE}`), "").replace(/^\/api\/v1/, "").split("?")[0],
            verb: verbOf(node, tree),
            where: path.relative(root, file).replaceAll("\\", "/"),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  return calls;
}

/** The method of the call a path sits in, or "?" when it is chosen elsewhere. */
function verbOf(node, tree) {
  for (let parent = node.parent, depth = 0; parent && depth < 6 && !ts.isBlock(parent); parent = parent.parent, depth += 1) {
    if (!ts.isCallExpression(parent)) continue;
    const method = parent.expression.getText(tree).match(/\.(get|post|put|patch|delete)$/);
    if (method) return method[1].toUpperCase();
    const rest = parent.arguments.map((argument) => argument.getText(tree)).join(" ");
    const written = rest.match(new RegExp(`method:\\s*["'](${VERBS})["']`));
    if (written) return written[1];
    return parent.arguments.length === 1 && /fetch|request|api|load|get|query|resource/i.test(parent.expression.getText(tree)) ? "GET" : "?";
  }
  return "?";
}

function callersOf(route, calls) {
  const parts = route.url.split("/").slice(1);
  const pattern = parts.map((part) => (part === ":id" ? "[^/]+" : part === ":rest" ? ".+" : `(?:${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}|${HOLE})`));
  const whole = new RegExp(`^/${pattern.join("/")}${HOLE}?$`);
  // A path whose first part is a variable is matched on the rest of it, when enough is left to be sure.
  const tail = parts.length > 2 ? new RegExp(`/${pattern.slice(1).join("/")}${HOLE}?$`) : null;
  const hits = calls.filter(
    (call) => whole.test(call.url) || (call.open && tail && call.url.split("/").filter((part) => part && !part.includes(HOLE)).length >= 2 && tail.test(call.url)),
  );
  const exact = hits.filter((call) => call.verb === route.verb);
  return exact.length ? exact : hits.filter((call) => call.verb === "?");
}

const web = readCalls(path.join(root, "apps/web/src"), path.join(root, "apps/web/src/app/api"));
const app = readCalls(path.join(root, "apps/mobile/src"));
const used = new Set();
const gaps = [];
const excused = [];
let both = 0;
for (const route of readRoutes()) {
  const onWeb = callersOf(route, web);
  const onApp = callersOf(route, app);
  if (onWeb.length && onApp.length) both += 1;
  if (Boolean(onWeb.length) === Boolean(onApp.length)) continue;
  const key = `${route.verb} ${route.url}`;
  const reason = allowed[key];
  if (reason) used.add(key);
  (reason ? excused : gaps).push({ key, missing: onWeb.length ? "app" : "web", reason, where: [...new Set([...onWeb, ...onApp].map((call) => call.where))].slice(0, 2).join(", ") });
}
const stale = Object.keys(allowed).filter((key) => !used.has(key));

console.log(`${both} on both sides · ${excused.length} on one side for a reason · ${gaps.length} missing`);
if (process.argv.includes("--all")) for (const row of excused) console.log(`  ${row.key}: not in the ${row.missing}. ${row.reason}`);
for (const side of ["app", "web"]) {
  const rows = gaps.filter((row) => row.missing === side).sort((a, b) => a.key.localeCompare(b.key));
  if (rows.length) console.log(`\nMissing in the ${side}:\n${rows.map((row) => `  ${row.key}  ← ${row.where}`).join("\n")}`);
}
if (stale.length) console.log(`\nNo longer needed in scripts/web-app-parity.json:\n${stale.map((key) => `  ${key}`).join("\n")}`);
process.exitCode = gaps.length || stale.length ? 1 : 0;
