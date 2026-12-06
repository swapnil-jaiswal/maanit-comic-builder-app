import js from '@eslint/js';
import compat from 'eslint-plugin-compat';
import globals from 'globals';

export default [
  { ignores: ['dist/**', '**/node_modules/**'] },
  js.configs.recommended,
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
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
    files: ['test/**/*.js', 'e2e/**/*.js', '*.config.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
  },
];
