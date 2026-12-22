import tseslint from 'typescript-eslint'
import sonarjs from 'eslint-plugin-sonarjs'
import reactHooks from 'eslint-plugin-react-hooks'
import { sharedConfig } from '../../eslint.shared.mjs'

export default sharedConfig({
  tseslint,
  sonarjs,
  files: ['src/**/*.{ts,tsx}'],
  tsconfigRootDir: import.meta.dirname,
  extra: [
    {
      files: ['src/**/*.{ts,tsx}'],
      plugins: { 'react-hooks': reactHooks },
      rules: {
        'react-hooks/rules-of-hooks': 'error',
        'react-hooks/exhaustive-deps': 'error',
      },
    },
  ],
})
