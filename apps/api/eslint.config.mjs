import tseslint from 'typescript-eslint'
import sonarjs from 'eslint-plugin-sonarjs'
import { sharedConfig } from '../../eslint.shared.mjs'

export default sharedConfig({
  tseslint,
  sonarjs,
  files: ['src/**/*.ts', 'test/**/*.ts'],
  tsconfigRootDir: import.meta.dirname,
  extra: [
    // Server code logs through platform/logger (structured, redacted).
    { files: ['src/**/*.ts'], rules: { 'no-console': 'error' } },
  ],
})
