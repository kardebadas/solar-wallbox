import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['dist/', 'data/'] },
  tseslint.configs.recommended,
  {
    rules: {
      complexity: ['error', 12],
      'max-lines-per-function': ['error', { max: 48, skipBlankLines: true, skipComments: true }],
      'max-lines': ['error', 480],
      'max-depth': ['error', 3],
      'max-params': ['error', 5],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
);
