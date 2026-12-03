import {defineConfig} from 'vitest/config';

export default defineConfig({
	resolve: {tsconfigPaths: true},
	test: {
		globals: true,
		environment: 'node',
		include: ['{src,app,scripts}/**/*.test.{ts,tsx}'],
		setupFiles: './vitest.setup.ts',
		coverage: {
			provider: 'v8',
			include: ['src/core/**/*.ts', 'src/server/**/*.ts'],
			exclude: ['**/*.test.{ts,tsx}', 'src/testing/**', '**/*.d.ts'],
			reporter: ['text-summary', 'lcov'],
		},
	},
});
