/** @type {import('ts-jest').JestConfigWithTsJest} */

module.exports = {
  displayName: 'Tests Easycredit connector - shopmacher-easycredit-connector',
  preset: 'ts-jest',
  testEnvironment: 'node',
  clearMocks: true,
  setupFiles: ['<rootDir>/src/jest.setup.ts'],
  setupFilesAfterEnv: ['<rootDir>/src/jest.setupAfterEnv.ts'],
  modulePathIgnorePatterns: ['<rootDir>/src/jest.setup.ts'],
  roots: ['./test'],
  reporters: ['default'],
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.d.ts', '!src/jest.setup*.ts'],
  coverageThreshold: { global: { branches: 80, functions: 80, lines: 80, statements: 80 } },
};
