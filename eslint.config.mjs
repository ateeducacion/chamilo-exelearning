import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['resources/js/reader/*.min.js'] },
  js.configs.recommended,
  {
    files: ['resources/js/**/*.{js,mjs}', 'tests/js/**/*.js', 'tests/e2e/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    files: ['resources/js/editor-bridge.js', 'resources/js/viewer.js'],
    languageOptions: { sourceType: 'script' },
  },
];
