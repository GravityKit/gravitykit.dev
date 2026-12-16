#!/usr/bin/env node

/**
 * Enhance Documentation for LLM Consumption
 *
 * This script post-processes generated hooks documentation to:
 *
 * 1. Build per-product and full JSON hook indexes under static/api
 * 2. Fill missing descriptions/examples in the JSON payloads
 * 3. Update static/llms.txt with URL structure, reference indexes, per-product links, and stats
 *
 * Usage:
 *   npm run llm:enhance
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readAllProductVersions } from '../src/utils/read-product-versions.mjs';
import { buildReferenceSections } from './lib/llms-sections.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

// ANSI colors
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
};

/**
 * Write a colored log message.
 * @param {string} message
 * @param {string} [color]
 * @returns {void}
 */
function log(message, color = '') {
  console.log(`${color}${message}${colors.reset}`);
}

/**
 * Generate a description from hook name and type when one doesn't exist.
 * @param {string} hookName
 * @param {string} hookType
 * @param {Array<{name: string}>} [params]
 * @returns {string}
 */
function generateDescription(hookName, hookType, params = []) {
  // Parse the hook name to extract meaningful parts
  const parts = hookName.split(/[/_]/).filter(Boolean);

  // Build description from parts
  const action = hookType === 'action' ? 'Fires' : 'Filters';
  const context = parts.slice(-2).join(' ').replace(/-/g, ' ');

  // Identify common patterns
  if (hookName.includes('/before')) {
    return `${action} before ${context.replace('before', '').trim()} processing.`;
  }
  if (hookName.includes('/after')) {
    return `${action} after ${context.replace('after', '').trim()} processing.`;
  }
  if (hookType === 'filter' && params.length > 0) {
    return `Filters the ${params[0].name.replace(/_/g, ' ')} value.`;
  }

  return `${action} during ${context} processing.`;
}

/**
 * Infer category/tags from a hook name.
 * @param {string} hookName
 * @returns {string[]}
 */
function inferCategories(hookName) {
  const categories = [];
  const name = hookName.toLowerCase();

  // Core categories
  if (name.includes('entry') || name.includes('entries')) categories.push('entries');
  if (name.includes('field')) categories.push('fields');
  if (name.includes('search') || name.includes('filter')) categories.push('search');
  if (name.includes('template') || name.includes('render')) categories.push('rendering');
  if (name.includes('edit')) categories.push('editing');
  if (name.includes('view')) categories.push('views');
  if (name.includes('form')) categories.push('forms');
  if (name.includes('widget')) categories.push('widgets');
  if (name.includes('export')) categories.push('export');
  if (name.includes('import')) categories.push('import');
  if (name.includes('calendar') || name.includes('event')) categories.push('calendar');
  if (name.includes('chart')) categories.push('charts');
  if (name.includes('map') || name.includes('marker')) categories.push('maps');
  if (name.includes('board') || name.includes('card') || name.includes('lane')) categories.push('kanban');
  if (name.includes('approval') || name.includes('approve')) categories.push('approval');
  if (name.includes('notification') || name.includes('email')) categories.push('notifications');
  if (name.includes('permission') || name.includes('capability') || name.includes('access')) categories.push('permissions');
  if (name.includes('admin')) categories.push('admin');
  if (name.includes('frontend')) categories.push('frontend');
  if (name.includes('api') || name.includes('rest')) categories.push('api');
  if (name.includes('shortcode')) categories.push('shortcodes');
  if (name.includes('script') || name.includes('style') || name.includes('css')) categories.push('assets');
  if (name.includes('cache')) categories.push('caching');

  // Timing categories
  if (name.includes('before') || name.includes('pre_')) categories.push('before');
  if (name.includes('after') || name.includes('post_')) categories.push('after');

  return categories.length > 0 ? categories : ['general'];
}

/**
 * Find related hooks based on naming patterns.
 * @param {string} hookName
 * @param {string[]} allHookNames
 * @returns {string[]}
 */
function findRelatedHooks(hookName, allHookNames) {
  const related = [];

  // Remove before/after to find pairs
  const baseName = hookName
    .replace(/\/before$/, '')
    .replace(/\/after$/, '')
    .replace(/_before$/, '')
    .replace(/_after$/, '')
    .replace(/\/pre_/, '/')
    .replace(/\/post_/, '/');

  for (const other of allHookNames) {
    if (other === hookName) continue;

    const otherBase = other
      .replace(/\/before$/, '')
      .replace(/\/after$/, '')
      .replace(/_before$/, '')
      .replace(/_after$/, '')
      .replace(/\/pre_/, '/')
      .replace(/\/post_/, '/');

    // Same base = related (before/after pairs)
    if (baseName === otherBase) {
      related.push(other);
      continue;
    }

    // Similar prefix (same feature area)
    const hookPrefix = hookName.split('/').slice(0, -1).join('/');
    const otherPrefix = other.split('/').slice(0, -1).join('/');
    if (hookPrefix && hookPrefix === otherPrefix && related.length < 5) {
      related.push(other);
    }
  }

  return related.slice(0, 5); // Limit to 5 related hooks
}

/**
 * Generate a usage example for JSON output.
 * @param {string} hookName
 * @param {string} hookType
 * @param {Array<{name: string}>} [params]
 * @returns {string}
 */
function generateExample(hookName, hookType, params = []) {
  const paramList = params.map(p => `$${p.name}`).join(', ');
  const paramCount = params.length;
  const funcName = hookName.replace(/[^a-z0-9]/gi, '_');

  if (hookType === 'action') {
    return `add_action( '${hookName}', function(${paramList}) {
    // Your code here
}${paramCount > 0 ? `, 10, ${paramCount}` : ''} );`;
  } else {
    const returnVar = params[0]?.name || 'value';
    return `add_filter( '${hookName}', function(${paramList}) {
    // Modify $${returnVar} as needed
    return $${returnVar};
}${paramCount > 0 ? `, 10, ${paramCount}` : ''} );`;
  }
}

/**
 * Parse a hook markdown file and extract metadata.
 * @param {string} filePath
 * @param {string} productId
 * @param {string} hookType
 * @returns {object|null}
 */
function parseHookFile(filePath, productId, hookType) {
  const content = fs.readFileSync(filePath, 'utf8');
  const fileName = path.basename(filePath, '.md');

  // Skip index files
  if (fileName === 'index') return null;

  // Extract frontmatter
  const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);
  const frontmatter = frontmatterMatch ? frontmatterMatch[1] : '';

  // Parse frontmatter fields
  const getId = () => {
    const match = frontmatter.match(/^id:\s*(.+)$/m);
    return match ? match[1].trim() : fileName;
  };

  const getTitle = () => {
    const match = frontmatter.match(/^title:\s*["']?(.+?)["']?$/m);
    return match ? match[1].trim() : fileName;
  };

  // Extract the ACTUAL hook name from the markdown heading (e.g., "# Filter: gravityview_field_output")
  // or from the sidebar_label which contains the real hook name
  const getActualHookName = () => {
    // Try to get from the heading first (most reliable)
    const headingMatch = content.match(/^# (?:Action|Filter):\s*(.+)$/m);
    if (headingMatch) {
      // The heading escapes braces for Markdown; the name must not.
      return headingMatch[1].trim().replace(/\\([{}])/g, '$1');
    }

    // Fall back to sidebar_label which usually has the real name
    const sidebarMatch = frontmatter.match(/^sidebar_label:\s*["']?(.+?)["']?$/m);
    if (sidebarMatch) {
      return sidebarMatch[1].trim();
    }

    // Last resort: use the id
    return getId();
  };

  const hookName = getActualHookName();

  // Real names of a hook with a variable in its name, from scripts/lib/dynamic-hooks.mjs
  const namesMatch = frontmatter.match(/^hook_names:\s*(\[.*\])$/m);
  const names = namesMatch ? JSON.parse(namesMatch[1]) : [];

  // Extract parameters table FIRST (needed for description generation)
  const params = [];
  const paramsMatch = content.match(/## Parameters\n\n\|[^\n]+\n\|[^\n]+\n((?:\|[^\n]+\n)*)/);
  if (paramsMatch) {
    const rows = paramsMatch[1].trim().split('\n');
    for (const row of rows) {
      const cells = row.split('|').map(c => c.trim()).filter(Boolean);
      if (cells.length >= 3) {
        // Clean up parameter name: remove $, ↳ (nested indicator), and extra whitespace
        let paramName = cells[0]
          .replace(/^\$/, '')           // Remove leading $
          .replace(/^↳\s*/, '')         // Remove ↳ prefix (nested param indicator)
          .replace(/^\$/, '')           // Remove $ again if it follows ↳
          .trim();

        params.push({
          name: paramName,
          type: cells[1].replace(/`/g, ''),
          description: cells[2],
        });
      }
    }
  }

  // Extract description (first paragraph after the main title, before ## heading)
  // Look for content between "# Action/Filter: hookname" and the first "## " section
  const contentAfterFrontmatter = content.replace(/^---[\s\S]*?---\n*/, '');
  const descMatch = contentAfterFrontmatter.match(/^# (?:Action|Filter):[^\n]+\n\n([^#`|\n][^\n]*)/);
  let description = descMatch ? descMatch[1].trim() : '';

  // If description is empty, starts with code/table markers, or is garbage, generate one
  if (!description || description.startsWith('|') || description.startsWith('`') || description === 'Name' || description.length < 10) {
    description = generateDescription(hookName, hookType, params);
  }

  // Generate usage example for JSON
  const example = generateExample(names[0] ?? hookName, hookType, params);

  // Extract since version
  const sinceMatch = content.match(/### Since\n\n-\s*(.+)/);
  const since = sinceMatch ? sinceMatch[1].trim() : null;

  // Extract source location
  const sourceMatch = content.match(/Defined in `([^`]+)` at line (\d+)/);
  const source = sourceMatch ? {
    file: sourceMatch[1],
    line: parseInt(sourceMatch[2], 10),
  } : null;

  return {
    id: getId(),           // File ID for URL construction
    name: hookName,        // Actual hook name (e.g., "gk/gravityactions/after_modal_render")
    ...(names.length > 0 && { names }), // Real names, when `name` holds a variable
    type: hookType,
    product: productId,
    description,
    parameters: params,
    categories: inferCategories(hookName),
    example,               // Usage example code
    since,
    source,
    url: `/docs/${productId}/${hookType}s/${getId()}/`,
  };
}

/**
 * Scan all products and collect hook data.
 * @returns {object}
 */
function collectAllHooks() {
  const docsDir = path.join(PROJECT_ROOT, 'docs');
  const configPath = path.join(PROJECT_ROOT, 'repos-config.json');

  if (!fs.existsSync(configPath)) {
    throw new Error('repos-config.json not found');
  }

  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

  // Read actual plugin versions from repositories
  const productVersions = readAllProductVersions(config.products);

  const allHooks = {
    generated: new Date().toISOString(),
    products: {},
    hooks: [],
    stats: {
      totalHooks: 0,
      totalActions: 0,
      totalFilters: 0,
      productCount: 0,
    },
  };

  for (const product of config.products) {
    const productDir = path.join(docsDir, product.id);
    if (!fs.existsSync(productDir)) continue;

    const productVersion = productVersions.get(product.id);
    const productHooks = {
      id: product.id,
      label: product.label,
      repo: product.repo,
      ...(productVersion && { version: productVersion }), // Include version if found
      actions: [],
      filters: [],
    };

    // Process actions
    const actionsDir = path.join(productDir, 'actions');
    if (fs.existsSync(actionsDir)) {
      const files = fs.readdirSync(actionsDir).filter(f => f.endsWith('.md'));
      for (const file of files) {
        const hook = parseHookFile(path.join(actionsDir, file), product.id, 'action');
        if (hook) {
          productHooks.actions.push(hook.name);  // Use actual hook name
          allHooks.hooks.push(hook);
          allHooks.stats.totalActions++;
        }
      }
    }

    // Process filters
    const filtersDir = path.join(productDir, 'filters');
    if (fs.existsSync(filtersDir)) {
      const files = fs.readdirSync(filtersDir).filter(f => f.endsWith('.md'));
      for (const file of files) {
        const hook = parseHookFile(path.join(filtersDir, file), product.id, 'filter');
        if (hook) {
          productHooks.filters.push(hook.name);  // Use actual hook name
          allHooks.hooks.push(hook);
          allHooks.stats.totalFilters++;
        }
      }
    }

    if (productHooks.actions.length > 0 || productHooks.filters.length > 0) {
      allHooks.products[product.id] = productHooks;
      allHooks.stats.productCount++;
    }
  }

  allHooks.stats.totalHooks = allHooks.stats.totalActions + allHooks.stats.totalFilters;

  // Second pass: Add related hooks now that we have all hook names
  const allHookNames = allHooks.hooks.map(h => h.name);
  for (const hook of allHooks.hooks) {
    hook.related = findRelatedHooks(hook.name, allHookNames);
  }

  return allHooks;
}

/**
 * Main entry point.
 * @returns {Promise<number>}
 */
async function main() {
  log('\n📚 Enhancing Documentation for LLM Consumption\n', colors.bright);

  // Step 1: Collect all hooks data
  log('▶ Collecting hooks data...', colors.cyan);
  const hooksData = collectAllHooks();
  log(`  Found ${hooksData.stats.totalHooks} hooks across ${hooksData.stats.productCount} products`, colors.green);

  // Step 2: Write per-product JSON files (primary method for LLMs)
  log('\n▶ Generating per-product JSON APIs...', colors.cyan);
  const apiDir = path.join(PROJECT_ROOT, 'static', 'api');
  const hooksDir = path.join(apiDir, 'hooks');
  fs.mkdirSync(hooksDir, { recursive: true });

  // Create individual product JSON files
  for (const [productId, productInfo] of Object.entries(hooksData.products)) {
    const productHooks = hooksData.hooks.filter(h => h.product === productId);
    const productData = {
      generated: hooksData.generated,
      product: productInfo,
      hooks: productHooks,
      stats: {
        total: productHooks.length,
        actions: productHooks.filter(h => h.type === 'action').length,
        filters: productHooks.filter(h => h.type === 'filter').length,
      },
    };

    const productJsonPath = path.join(hooksDir, `${productId}.json`);
    fs.writeFileSync(productJsonPath, JSON.stringify(productData, null, 2));
  }
  log(`  Created: static/api/hooks/{product}.json (${Object.keys(hooksData.products).length} files)`, colors.green);

  // Step 3: Create index.json with product list and stats (lightweight)
  const indexData = {
    generated: hooksData.generated,
    baseUrl: '/api/hooks/',
    stats: hooksData.stats,
    products: Object.entries(hooksData.products).map(([id, info]) => ({
      id,
      label: info.label,
      repo: info.repo,
      ...(info.version && { version: info.version }), // Include version if available
      actions: info.actions.length,
      filters: info.filters.length,
      total: info.actions.length + info.filters.length,
      url: `/api/hooks/${id}.json`,
    })),
  };

  const indexJsonPath = path.join(hooksDir, 'index.json');
  fs.writeFileSync(indexJsonPath, JSON.stringify(indexData, null, 2));
  log(`  Created: static/api/hooks/index.json (product directory)`, colors.green);

  // Step 4: Keep full hooks.json for backward compatibility but note it's large
  const hooksJsonPath = path.join(apiDir, 'hooks.json');
  fs.writeFileSync(hooksJsonPath, JSON.stringify(hooksData, null, 2));
  const sizeKB = Math.round(fs.statSync(hooksJsonPath).size / 1024);
  log(`  Created: static/api/hooks.json (${sizeKB}KB - use per-product files instead)`, colors.yellow);

  // Step 5: Create a compact version for quick lookups
  const compactHooks = {
    generated: hooksData.generated,
    hooks: hooksData.hooks.map(h => ({
      n: h.name,           // name
      t: h.type[0],        // type: 'a' or 'f'
      p: h.product,        // product
      d: h.description,    // description
      u: h.url,            // url
    })),
  };

  const compactJsonPath = path.join(apiDir, 'hooks-compact.json');
  fs.writeFileSync(compactJsonPath, JSON.stringify(compactHooks));
  log(`  Created: static/api/hooks-compact.json`, colors.green);

  // Step 6: Create or update root llms.txt with stats
  log('\n▶ Creating/Updating llms.txt...', colors.cyan);
  const llmsPath = path.join(PROJECT_ROOT, 'static', 'llms.txt');

  // Generate the product IDs list
  const productIds = Object.keys(hooksData.products).join(', ');

  // Stats section that gets updated each time
  const statsSection = `## Statistics (Auto-Updated)

- **Total Hooks:** ${hooksData.stats.totalHooks}
- **Actions:** ${hooksData.stats.totalActions}
- **Filters:** ${hooksData.stats.totalFilters}
- **Products:** ${hooksData.stats.productCount}
- **Last Updated:** ${new Date().toISOString().split('T')[0]}
`;

  const urlStructureSection = `## URL Structure

Documentation follows this pattern:
- \`/docs/{product}/\` - Product overview
- \`/docs/{product}/llms.txt\` - Product-specific AI documentation
- \`/docs/{product}/actions/\` - All actions for product
- \`/docs/{product}/filters/\` - All filters for product
- \`/docs/{product}/actions/{hook-name}.md\` - Individual action documentation
- \`/docs/{product}/filters/{hook-name}/\` - Individual filter documentation
`;

  const perProductSection = `## Per-Product Documentation Files

For detailed product-specific documentation optimized for AI assistants, see:

${Object.entries(hooksData.products)
  .map(([productId, productInfo]) => {
    const hookCount = hooksData.hooks.filter(h => h.product === productId).length;
    return `- \`/docs/${productId}/llms.txt\` - ${productInfo.label} (${hookCount} hooks)`;
  })
  .join('\n')}

These files provide:
- Product overview and capabilities
- Top 10-15 most commonly used hooks with full examples
- Hooks organized by use case (display, data, fields, search, etc.)
- Common integration patterns specific to each product
- Hook naming conventions and best practices
- Pro tips for AI assistants working with the product

Use these files for focused, product-specific context when working with a particular GravityKit product.
`;

  // Every index page, and each merge tag and modifier page. merge-tags.json comes from
  // merge-tags:generate, which the deploy runs before this script.
  const docsDir = path.join(PROJECT_ROOT, 'docs');
  const referenceProducts = Object.entries(hooksData.products).map(([id, info]) => ({
    id,
    label: info.label,
    hasFilters: fs.existsSync(path.join(docsDir, id, 'filters')),
    hasActions: fs.existsSync(path.join(docsDir, id, 'actions')),
    hasApi: fs.existsSync(path.join(docsDir, id, 'api', 'index.md')),
  }));
  const mergeTagsPath = path.join(PROJECT_ROOT, 'static', 'api', 'merge-tags.json');
  const mergeTags = fs.existsSync(mergeTagsPath) ? JSON.parse(fs.readFileSync(mergeTagsPath, 'utf8')) : null;
  if (!mergeTags) log('  static/api/merge-tags.json not found: llms.txt lists no merge tag pages', colors.yellow);
  const referenceSection = buildReferenceSections({ siteUrl: 'https://www.gravitykit.dev', products: referenceProducts, mergeTags });

  // Full template for llms.txt - used when file doesn't exist
  const llmsTemplate = `# GravityKit Developer Documentation

> GravityKit builds WordPress plugins that extend Gravity Forms. This documentation covers all hooks (actions and filters) available for developers.

## About This Documentation

This site documents WordPress hooks (actions and filters) for GravityKit products. Use this documentation to:
- Customize GravityKit plugin behavior
- Integrate with GravityKit products
- Build extensions and add-ons
- Modify default functionality

## Products Documented

- **GravityView** - Display Gravity Forms entries in customizable Views (tables, lists, maps, DataTables)
- **GravityCalendar** - Display entries as calendar events
- **GravityCharts** - Visualize form data with charts
- **GravityImport** - Import CSV/Excel data into Gravity Forms
- **GravityExport** - Export entries to CSV, Excel, PDF
- **GravityEdit** - Frontend entry editing
- **GravityMath** - Calculations and math operations
- **GravityActions** - Bulk actions and workflows
- **GravityRevisions** - Entry revision history

Plus 20+ additional products and extensions.

${urlStructureSection}

${referenceSection}
## Machine-Readable Data

For programmatic access to hook information and code structure:

### Class Relationship Graphs (For Code Understanding)
- \`/relations/{product-id}.json\` - Class inheritance, traits, dependencies, and call graphs

These relationship files enable AI assistants to understand codebase architecture without direct code access. Each file contains:
- **extends** - Parent class inheritance
- **implements** - Interface implementations
- **uses** - Trait usage
- **dependencies** - Constructor/method type-hinted dependencies
- **instantiates** - Classes created via \`new\`
- **staticCalls** - Static method calls to other classes
- **usedBy** - Reverse lookup (what uses this class)

### Hooks APIs (For WordPress Integration)
- \`/api/hooks/index.json\` - Product directory with stats (~6KB)
- \`/api/hooks/{product-id}.json\` - Individual product hooks (1KB-408KB each)

Example workflow:
1. Fetch \`/api/hooks/index.json\` to discover available products
2. Fetch \`/api/hooks/gravityview.json\` for GravityView hooks only (408KB)
3. Fetch \`/api/hooks/gravityedit.json\` for GravityEdit hooks only (21KB)

### Full Database (Large - 728KB)
- \`/api/hooks.json\` - All ${hooksData.stats.totalHooks} hooks in one file
- \`/api/hooks-compact.json\` - Minimal format for quick searches

### Product IDs
${productIds}

${perProductSection}

## Related Resources

- Main documentation: https://www.gravitykit.com/docs/
- Support: https://www.gravitykit.com/support/
- GitHub: https://github.com/GravityKit

## For AI Assistants

When helping developers with GravityKit:
1. Check the specific product's hooks section or use \`/docs/{product}/llms.txt\` for focused context
2. Look for filters to modify data, actions for side effects
3. Note the hook's parameters and their types
4. Include the full hook name with any dynamic portions (e.g., \`{field_type}\`)
5. Check related hooks for comprehensive solutions

${statsSection}`;

  let llmsContent;

  if (fs.existsSync(llmsPath)) {
    // File exists - update the stats section
    llmsContent = fs.readFileSync(llmsPath, 'utf8');

    // Replace or append URL structure section
    if (llmsContent.includes('## URL Structure')) {
      llmsContent = llmsContent.replace(
        /## URL Structure[\s\S]*?(?=\n##|$)/,
        urlStructureSection
      );
    } else if (llmsContent.includes('## Machine-Readable Data')) {
      llmsContent = llmsContent.replace(
        '## Machine-Readable Data',
        `${urlStructureSection}\n\n## Machine-Readable Data`
      );
    } else {
      llmsContent += `\n\n${urlStructureSection}`;
    }

    // Replace or insert the reference section. Its own subheadings are ### and deeper.
    if (llmsContent.includes('## Reference Sections')) {
      llmsContent = llmsContent.replace(/## Reference Sections[\s\S]*?(?=\n## |$)/, referenceSection);
    } else if (llmsContent.includes('## Machine-Readable Data')) {
      llmsContent = llmsContent.replace('## Machine-Readable Data', `${referenceSection}\n## Machine-Readable Data`);
    } else {
      llmsContent += `\n\n${referenceSection}`;
    }

    // Replace or append per-product section
    if (llmsContent.includes('## Per-Product Documentation Files')) {
      llmsContent = llmsContent.replace(
        /## Per-Product Documentation Files[\s\S]*?(?=\n##|$)/,
        perProductSection
      );
    } else if (llmsContent.includes('## Related Resources')) {
      llmsContent = llmsContent.replace(
        '## Related Resources',
        `${perProductSection}\n\n## Related Resources`
      );
    } else {
      llmsContent += `\n\n${perProductSection}`;
    }

    // Replace or append stats
    if (llmsContent.includes('## Statistics (Auto-Updated)')) {
      llmsContent = llmsContent.replace(
        /## Statistics \(Auto-Updated\)[\s\S]*?(?=\n##|$)/,
        statsSection
      );
    } else {
      llmsContent += '\n' + statsSection;
    }
    log(`  Updated: static/llms.txt`, colors.green);
  } else {
    // File doesn't exist - create it from template
    llmsContent = llmsTemplate;
    log(`  Created: static/llms.txt`, colors.green);
  }

  fs.writeFileSync(llmsPath, llmsContent);

  // Summary
  log('\n✅ LLM Enhancement Complete!\n', colors.bright + colors.green);
  log('Files created/updated:', colors.yellow);
  log('  • static/api/hooks/index.json - Product directory (lightweight)');
  log('  • static/api/hooks/{product}.json - Per-product hooks (25 files)');
  log('  • static/api/hooks.json - Full database (large, use per-product instead)');
  log('  • static/api/hooks-compact.json - Compact version for quick lookups');
  log('  • static/llms.txt - LLM context file with updated stats\n');

  log('Recommended usage:', colors.cyan);
  log('  1. Fetch /api/hooks/index.json to discover products');
  log('  2. Fetch /api/hooks/{product}.json for specific product hooks (JSON)');
  log('  3. Read /docs/{product}/llms.txt for AI-optimized product documentation');
  log('  4. Use /llms.txt for overall AI assistant context\n');

  return 0;
}

process.exit(await main());
