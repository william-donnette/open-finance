import {defineConfig, globalIgnores} from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

export default defineConfig([
	...nextVitals,
	...nextTypescript,
	{
		rules: {
			'no-console': ['error', {allow: ['warn', 'error', 'info']}],
		},
	},
	globalIgnores(['.next/**', 'coverage/**', 'next-env.d.ts', 'public/**', 'drizzle/**', 'data/**']),
]);
