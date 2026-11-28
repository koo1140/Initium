module.exports = [
  {
    files: ['server/**/*.js', 'public/scripts/**/*.js', '*.js'],
    ignores: ['node_modules/**', 'public/scripts/syntax-highlight.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'script',
    },
    rules: {
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-const-assign': 'error',
      'no-redeclare': 'error',
      'no-func-assign': 'error',
      'no-obj-calls': 'error',
      'no-unexpected-multiline': 'error',
      'no-unsafe-finally': 'error',
      'valid-typeof': 'error',
    },
  },
];
