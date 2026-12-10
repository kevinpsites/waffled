// Lint rules shared by apps/api and apps/web. The apps are not an npm workspace, so
// each app's eslint.config.mjs imports its own plugin copies and passes them in.
//
// Ratchet, not a mass fix: violations that existed when a rule was switched on are
// recorded per file in that app's eslint-suppressions.json (ESLint bulk suppressions),
// so CI fails only on NEW errors. Fixing old ones shrinks the file: run
// `npm run lint:prune`. Complexity is a warning (reported, never blocking).
export function sharedConfig({ tseslint, sonarjs, files, tsconfigRootDir, extra = [] }) {
  return tseslint.config(
    { ignores: ['dist/**', 'node_modules/**', 'coverage/**'] },
    {
      files,
      extends: [tseslint.configs.recommended],
      languageOptions: {
        parserOptions: { projectService: true, tsconfigRootDir },
      },
      linterOptions: { reportUnusedDisableDirectives: 'error' },
      plugins: { sonarjs },
      rules: {
        '@typescript-eslint/no-floating-promises': 'error',
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
        'sonarjs/cognitive-complexity': ['warn', 15],
      },
    },
    ...extra,
  )
}
