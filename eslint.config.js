/**
 * @fileoverview ESLint setup: Google's TypeScript style (gts) plus the Google TypeScript
 * guide's naming and export rules that gts leaves out. See STYLE.md.
 */

import globals from 'globals';
import gts from 'gts/build/src/index.js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/.wrangler/',
      '**/target/',
      '**/gen/',
      'apps/web/public/',
    ],
  },
  ...gts,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parserOptions: {
        // Find each file's own tsconfig instead of gts's single root one.
        project: null,
        projectService: {
          // Build config files that no tsconfig includes.
          allowDefaultProject: [
            'apps/web/vite.config.ts',
            'apps/worker/vitest.config.ts',
          ],
        },
      },
    },
    rules: {
      // TypeScript itself reports unknown names, with the right globals per package.
      'no-undef': 'off',
      // Google TypeScript guide: named exports only.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExportDefaultDeclaration',
          message: 'Use a named export (Google TypeScript guide).',
        },
      ],
      // Google TypeScript guide: identifier naming.
      '@typescript-eslint/naming-convention': [
        'error',
        {selector: 'default', format: ['camelCase']},
        // Preact components are functions in UpperCamelCase (STYLE.md exception).
        {selector: 'function', format: ['camelCase', 'PascalCase']},
        {
          selector: 'variable',
          format: ['camelCase', 'UPPER_CASE', 'PascalCase'],
          leadingUnderscore: 'allow',
        },
        {
          selector: 'parameter',
          format: ['camelCase'],
          leadingUnderscore: 'allow',
        },
        {selector: 'typeLike', format: ['PascalCase']},
        {selector: 'enumMember', format: ['UPPER_CASE']},
        // Object keys often mirror outside data (Discord, D1 rows), so they are not checked.
        {selector: 'property', format: null},
        {selector: 'import', format: null},
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      // Google TypeScript guide: === always, except `== null`, which also matches undefined.
      eqeqeq: ['error', 'always', {null: 'ignore'}],
      // A leading underscore marks a value that must be named but is not used, such as a
      // field taken out of an object with destructuring.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
    },
  },
  {
    // Config files that tools must load by default export.
    files: [
      '**/vite.config.ts',
      '**/vitest.config.ts',
      'eslint.config.js',
      // Cloudflare loads the Worker from its default export.
      'apps/worker/src/index.ts',
    ],
    rules: {'no-restricted-syntax': 'off'},
  },
  {
    // Plain JavaScript: test and build scripts that run in Node and drive a browser.
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {globals: {...globals.node, ...globals.browser}},
  },
  {
    // gts assumes CommonJS config files; this repository uses ES modules.
    files: ['eslint.config.js'],
    languageOptions: {sourceType: 'module'},
  },
);
