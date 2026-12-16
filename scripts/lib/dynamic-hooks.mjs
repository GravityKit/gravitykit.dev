/**
 * Some hooks have a variable in their name: `apply_filters( "gravityview/template/field/{$type}/output" )`
 * runs as `gravityview/template/field/text/output`, `…/number/output` and so on. The parser prints the PHP
 * expression it found, so nobody searching for the name they use finds the page.
 *
 * This turns that expression into a readable template and lists the real names on the page. Templates come
 * from the parsed name. Real values cannot be read from it, so they live in `dynamic-hooks.json`.
 */

const PLACEHOLDER = /\{(\$[^}]+)\}/g;
const KEPT_VARIABLE = /^\$(?!this\b)\w+(?:->\w+|\[\w+\])?$/;
const MAX_NAMES = 200;

// A longer list is folded, so it does not push the parameters off the screen.
const MAX_OPEN_LIST = 12;

const unescapeBraces = (text) => text.replace(/\\([{}])/g, '$1');
const escapeBraces = (text) => text.replace(/[{}]/g, '\\$&');

/**
 * @param {string} expression  PHP expression, such as `$this->get_slug()`.
 * @returns {string} Placeholder, such as `{$slug}`.
 */
function toPlaceholder(expression) {
  const trimmed = expression.trim();
  if (KEPT_VARIABLE.test(trimmed)) return `{${trimmed}}`;

  const identifiers = trimmed.match(/[A-Za-z_]\w*/g) ?? ['value'];
  const name = identifiers.at(-1).replace(/^_+/, '').replace(/^get_/, '');
  return `{$${name}}`;
}

/**
 * @param {string} list  Comma-separated arguments; commas inside brackets do not split.
 * @returns {string[]}
 */
function splitArguments(list) {
  const args = [''];
  let depth = 0;
  for (const char of list) {
    if ('(['.includes(char)) depth++;
    if (')]'.includes(char)) depth--;
    const isSeparator = char === ',' && depth === 0;
    if (isSeparator) args.push('');
    else args[args.length - 1] += char;
  }
  return args.map((arg) => arg.trim());
}

/**
 * @param {string} raw  Hook name as the parser printed it.
 * @returns {string|null} Readable name, or null when the whole name is one variable.
 */
export function toTemplate(raw) {
  const name = unescapeBraces(raw).trim();
  const isOnlyVariable = /^\$[\w>[\]-]+$/.test(name);
  if (isOnlyVariable) return null;

  const sprintf = name.match(/^sprintf\((.*)\)$/);
  if (sprintf) {
    const [format, ...args] = splitArguments(sprintf[1]);
    return format.replace(/%(?:\d+\$)?[sd]/g, () => toPlaceholder(args.shift() ?? '$value'));
  }

  const parts = name.split(/\s+\.\s+/);
  const isConcatenated = parts.length > 1;
  const joined = isConcatenated
    ? parts.map((part) => (/^\$|\(|^[\w\\]+::/.test(part) ? toPlaceholder(part) : part)).join('')
    : name;

  return joined.replace(PLACEHOLDER, (_, expression) => toPlaceholder(expression));
}

/**
 * @param {string} template
 * @returns {string[]} Variables in the template, such as `$field->type`.
 */
export function templateVars(template) {
  return [...new Set([...template.matchAll(PLACEHOLDER)].map((match) => match[1]))];
}

/**
 * @param {string} template
 * @returns {RegExp} Matches the real names. Values may contain slashes.
 */
export function compileTemplate(template) {
  const literals = template.split(/\{\$[^}]+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${literals.join('(.+?)')}$`);
}

/**
 * @param {{list?: string}} definition
 * @param {Record<string, object>} lists
 * @returns {{label?: string, open?: boolean, values?: string[]}}
 */
function resolveVar(definition, lists) {
  return definition?.list ? { ...lists[definition.list], ...definition } : (definition ?? {});
}

/**
 * @param {string} template
 * @param {Record<string, object>} [vars]
 * @param {Record<string, object>} [lists]
 * @returns {string[]} Every real name, or none when a variable has no known values.
 */
export function expandNames(template, vars = {}, lists = {}) {
  let names = [template];
  for (const variable of templateVars(template)) {
    const values = resolveVar(vars[variable], lists).values ?? [];
    names = names.flatMap((name) => values.map((value) => name.replaceAll(`{${variable}}`, value)));
  }
  const hasPlaceholders = templateVars(template).length > 0;
  return hasPlaceholders ? names.slice(0, MAX_NAMES) : [];
}

/**
 * @param {{template: string, entry: object, lists: Record<string, object>, names: string[]}} options
 * @returns {string} Markdown section, or an empty string when there is nothing to add.
 */
export function renderSection({ template, entry, lists, names }) {
  const vars = templateVars(template)
    .map((variable) => ({ variable, ...resolveVar(entry.vars?.[variable], lists) }))
    .filter((definition) => definition.label);

  const sentences = vars.map(({ variable, label }) => `\`{${variable}}\` is the ${label}.`);
  const blocks = [];

  if (names.length > 0) {
    const isOpen = vars.some((definition) => definition.open);
    sentences.push(isOpen ? 'Use the name with your value in it, for example:' : 'The hook runs under these names:');
    const bullets = names.map((name) => `- \`${name}\``);
    const isLong = bullets.length > MAX_OPEN_LIST;
    blocks.push(
      isLong
        ? `${bullets.slice(0, 3).join('\n')}\n\n<details>\n<summary>${bullets.length - 3} more names</summary>\n\n${bullets.slice(3).join('\n')}\n\n</details>`
        : bullets.join('\n'),
    );
  }

  if (entry.suffixes?.length) {
    const suffix = entry.suffixes.map((variable) => `_{${variable}}`).join('');
    const example = (names[0] ?? template) + entry.suffixes.map((_, i) => `_${5 + i}`).join('');
    blocks.push(`To run it for one form only, add the form ID: \`${template}${suffix}\`, for example \`${example}\`.`);
  }

  if (sentences.length > 0) blocks.unshift(sentences.join(' '));
  return blocks.length > 0 ? `## Hook names\n\n${blocks.join('\n\n')}\n` : '';
}

/**
 * @param {string} markdown
 * @param {string} section
 * @returns {string} Markdown with the section before the first heading under the title.
 */
function insertSection(markdown, section) {
  const lines = markdown.split('\n');
  let isInFence = false;
  const index = lines.findIndex((line) => {
    if (/^\s*(```|~~~)/.test(line)) isInFence = !isInFence;
    return !isInFence && /^#{2,3} /.test(line);
  });
  if (index === -1) return `${markdown.trimEnd()}\n\n${section}`;
  return [...lines.slice(0, index), ...section.split('\n'), ...lines.slice(index)].join('\n');
}

/**
 * Rewrite one generated hook page. The page's `id`, and so its URL, never changes.
 *
 * @param {string} markdown
 * @param {object} [entry]  The page's entry in `dynamic-hooks.json`.
 * @param {Record<string, object>} [lists]
 * @returns {{markdown: string, name: string, isUnnamed: boolean}} `isUnnamed` means the name is still a bare variable.
 */
export function rewriteHookPage(markdown, entry, lists = {}) {
  const raw = markdown.match(/^sidebar_label: "(.*)"$/m)?.[1] ?? '';
  const isDynamic = /\$|%[sd]/.test(raw);
  const isSkipped = Boolean(entry?.skip) || (!isDynamic && !entry);
  if (isSkipped) return { markdown, name: raw, isUnnamed: false };

  const template = entry?.template ?? toTemplate(raw);
  if (!template) return { markdown, name: raw, isUnnamed: true };

  const names = [...new Set([...expandNames(template, entry?.vars, lists), ...(entry?.names ?? [])])];
  const namesLine = names.length > 0 ? `\nhook_names: ${JSON.stringify(names)}` : '';

  // Replacement functions, because `$` is special in a replacement string.
  let result = markdown
    .replace(/^title: "(Action|Filter) - .*"$/m, (_, type) => `title: "${type} - ${template}"`)
    .replace(/^sidebar_label: ".*"$/m, () => `sidebar_label: "${template}"${namesLine}`)
    .replace(/^# (Action|Filter): .*$/m, (_, type) => `# ${type}: ${escapeBraces(template)}`);

  const section = renderSection({ template, entry: entry ?? {}, lists, names });
  if (section) result = insertSection(result, section);

  return { markdown: result, name: template, isUnnamed: false };
}

/**
 * @param {{lists: object, hooks: object}} overlay
 * @param {Array<{key: string, name: string, isUnnamed: boolean}>} pages
 * @param {string[]} productIds  Products generated in this run.
 * @returns {string[]} Things a person should look at. None of them should stop a deploy.
 */
export function findProblems(overlay, pages, productIds) {
  const problems = [];
  const keys = new Set(pages.map((page) => page.key));

  for (const key of Object.keys(overlay.hooks)) {
    const isInRun = productIds.includes(key.split('/')[0]);
    if (isInRun && !keys.has(key)) problems.push(`dynamic-hooks.json lists ${key}, but there is no such page.`);
  }

  const seen = new Map();
  for (const { key, name, isUnnamed } of pages) {
    if (isUnnamed) problems.push(`${key} is named after a variable (${name}). Add its real name to dynamic-hooks.json.`);

    const group = `${key.split('/').slice(0, 2).join('/')} ${name}`;
    const other = seen.get(group);
    if (other && (overlay.hooks[key] || overlay.hooks[other])) problems.push(`${key} and ${other} are both named ${name}.`);
    seen.set(group, key);
  }

  return problems;
}
