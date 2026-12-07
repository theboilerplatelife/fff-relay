/**
 * Runs the relay's tests. TypeScript, and the ES modules the @noble and @scure packages ship,
 * are turned into CommonJS by esbuild (jest.transform.cjs), so nothing else is needed.
 * @type {import('jest').Config}
 */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/relay/src/**/*.test.ts'],
  moduleNameMapper: {
    '^@domain/(.*)$': '<rootDir>/src/domain/$1',
    '^@infrastructure/(.*)$': '<rootDir>/src/infrastructure/$1',
  },
  transform: { '^.+\\.[cm]?[jt]s$': '<rootDir>/jest.transform.cjs' },
  transformIgnorePatterns: ['/node_modules/(?!(@noble|@scure)/)'],
  modulePathIgnorePatterns: ['<rootDir>/relay/dist/'],
}
