import js from '@eslint/js';
import compat from 'eslint-plugin-compat';
import globals from 'globals';

export default [
  { ignores: ['dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: {
      // 2022 for the class's one real private method (#write), which every
      // browser in "browserslist" supports (Chrome 112, Firefox 115, Safari 16.4).
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser },
    },
    plugins: { compat },
    rules: {
      // Flags browser APIs that Firefox 115 or Chromium 112 lack (see "browserslist" in package.json).
      'compat/compat': 'error',
    },
  },
  {
    files: ['src/sw/sw-template.js'],
    languageOptions: {
      sourceType: 'script',
      globals: { ...globals.serviceworker, __PRECACHE__: 'readonly' },
    },
  },
  {
    files: ['test/**/*.js', 'e2e/**/*.js', 'e2e-mobile/**/*.js', '*.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      // Tests run in Node, and the jsdom ones use the browser's document too.
      globals: { ...globals.node, ...globals.browser },
    },
    rules: {
      // A test stub may take an argument it does not read.
      'no-unused-vars': ['error', { args: 'none' }],
      // Tests that name a browser global in a `/* global */` comment keep working.
      'no-redeclare': ['error', { builtinGlobals: false }],
    },
  },
];
