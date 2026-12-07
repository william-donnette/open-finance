/**
 * Contrôles qualité d'Open Finance (`npm run check`, exécuté directement par Node >= 22.18).
 * Vérifie :
 * 1. Parité des traductions fr/en, variables d'interpolation et clés utilisées (AST TypeScript).
 * 2. Absence de texte utilisateur en dur dans le JSX (`app/`, `src/features/`, `src/ui/`).
 * 3. Architecture : sens des dépendances, pureté de `src/core/metrics/` et nommage des fichiers.
 * 4. ESLint sur `app`, `src`, `scripts`, `checks` et `electron`.
 */
import {spawnSync} from 'node:child_process';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ROOT = process.cwd();

/** Retourne tous les fichiers correspondants dans un dossier (récursif), en chemins relatifs POSIX. */
const walk = (dir: string, extensions: ReadonlyArray<string>): Array<string> => {
	const full = path.join(ROOT, dir);
	if (!existsSync(full)) {
		return [];
	}
	const results: Array<string> = [];
	const visit = (current: string): void => {
		for (const entry of readdirSync(current)) {
			const abs = path.join(current, entry);
			const stats = statSync(abs);
			if (stats.isDirectory()) {
				visit(abs);
			} else if (extensions.some((ext) => entry.endsWith(ext))) {
				results.push(path.relative(ROOT, abs).replaceAll('\\', '/'));
			}
		}
	};
	visit(full);
	return results.sort((a, b) => a.localeCompare(b));
};

/** Parse un fichier TypeScript / TSX en AST sans charger tout le projet. */
const parseFile = (file: string): ts.SourceFile => {
	const content = readFileSync(path.join(ROOT, file), 'utf8');
	const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	return ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, kind);
};

/** Aplatit un dictionnaire JSON de traductions en clés pointées (`menu.dashboard` → `"Tableau de bord"`). */
const flattenTranslations = (node: unknown, prefix = '', out: Map<string, string> = new Map()): Map<string, string> => {
	if (typeof node === 'string') {
		out.set(prefix, node);
		return out;
	}
	if (node && typeof node === 'object' && !Array.isArray(node)) {
		for (const [key, value] of Object.entries(node)) {
			const next = prefix ? `${prefix}.${key}` : key;
			flattenTranslations(value, next, out);
		}
		return out;
	}
	out.set(prefix, '');
	return out;
};

/** Extrait les variables d'interpolation `{{var}}` triées d'une chaîne i18next. */
const placeholdersOf = (text: string): Array<string> =>
	[...new Set([...text.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map((match) => match[1] ?? ''))].sort((a, b) => a.localeCompare(b));

/** Vérifie la parité fr/en, les variables d'interpolation et l'existence des clés statiques utilisées. */
const checkTranslations = (): Array<string> => {
	const errors: Array<string> = [];
	const frPath = path.join(ROOT, 'public/locales/fr/common.json');
	const enPath = path.join(ROOT, 'public/locales/en/common.json');
	if (!existsSync(frPath) || !existsSync(enPath)) {
		return ['Fichiers public/locales/{fr,en}/common.json introuvables.'];
	}
	const fr = flattenTranslations(JSON.parse(readFileSync(frPath, 'utf8')));
	const en = flattenTranslations(JSON.parse(readFileSync(enPath, 'utf8')));

	for (const [key, value] of fr) {
		if (!value.trim()) {
			errors.push(`fr : clé vide « ${key} »`);
		}
		if (!en.has(key)) {
			errors.push(`en : clé manquante « ${key} »`);
			continue;
		}
		const frVars = placeholdersOf(value).join(',');
		const enVars = placeholdersOf(en.get(key) ?? '').join(',');
		if (frVars !== enVars) {
			errors.push(`variables différentes pour « ${key} » (fr: [${frVars}], en: [${enVars}])`);
		}
	}
	for (const [key, value] of en) {
		if (!value.trim()) {
			errors.push(`en : clé vide « ${key} »`);
		}
		if (!fr.has(key)) {
			errors.push(`en : clé en trop « ${key} »`);
		}
	}

	// Vérifie que toute clé statique passée à translate('...') ou t('...') existe en français
	const sourceFiles = [...walk('app', ['.ts', '.tsx']), ...walk('src', ['.ts', '.tsx'])].filter(
		(file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx')
	);
	for (const file of sourceFiles) {
		const sf = parseFile(file);
		const visit = (node: ts.Node): void => {
			if (
				ts.isCallExpression(node) &&
				ts.isIdentifier(node.expression) &&
				(node.expression.text === 'translate' || node.expression.text === 't') &&
				node.arguments.length > 0
			) {
				const first = node.arguments[0];
				if (first && ts.isStringLiteral(first)) {
					const key = first.text;
					const exists = fr.has(key) || (fr.has(`${key}_one`) && fr.has(`${key}_other`));
					if (!exists) {
						errors.push(`${file} : clé de traduction inconnue « ${key} »`);
					}
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return errors;
};

/** Attributs JSX qui portent un texte affiché à l'utilisateur. */
const USER_TEXT_PROPS = new Set(['title', 'label', 'placeholder', 'description', 'okText', 'cancelText', 'emptyText', 'aria-label']);

/** Vérifie l'absence de texte en dur dans les nœuds JSX et attributs visibles des composants TSX. */
const checkHardcodedText = (): Array<string> => {
	const errors: Array<string> = [];
	const files = [
		...walk('app', ['.tsx']).filter((f) => f !== 'app/layout.tsx' && !f.startsWith('app/api/')),
		...walk('src/features', ['.tsx']),
		...walk('src/ui', ['.tsx']),
	];
	for (const file of files) {
		const sf = parseFile(file);
		const visit = (node: ts.Node): void => {
			if (ts.isJsxText(node)) {
				const text = node.getText(sf).replace(/\s+/g, ' ').trim();
				if (text && /[A-Za-zÀ-ÿ]{2,}/.test(text)) {
					const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
					errors.push(`${file}:${line} : texte JSX en dur « ${text} »`);
				}
			} else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && USER_TEXT_PROPS.has(node.name.text)) {
				if (node.initializer && ts.isStringLiteral(node.initializer) && /[A-Za-zÀ-ÿ]{2,}/.test(node.initializer.text)) {
					const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
					errors.push(`${file}:${line} : attribut en dur ${node.name.text}="${node.initializer.text}"`);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return errors;
};

/** Extrait tous les spécificateurs d'import statiques et dynamiques d'un fichier via son AST. */
const importsOf = (sf: ts.SourceFile): Array<string> => {
	const targets: Array<string> = [];
	const visit = (node: ts.Node): void => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
			targets.push(node.moduleSpecifier.text);
		} else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
			targets.push(node.moduleSpecifier.text);
		} else if (
			ts.isCallExpression(node) &&
			node.expression.kind === ts.SyntaxKind.ImportKeyword &&
			node.arguments[0] &&
			ts.isStringLiteral(node.arguments[0])
		) {
			targets.push(node.arguments[0].text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return targets;
};

/** Vérifie le sens des dépendances, la pureté de `src/core/metrics/` et le nommage kebab-case. */
const checkArchitecture = (): Array<string> => {
	const errors: Array<string> = [];
	const allFiles = [
		...walk('app', ['.ts', '.tsx']),
		...walk('src', ['.ts', '.tsx']),
		...walk('scripts', ['.ts']),
		...walk('checks', ['.ts']),
		...walk('electron', ['.ts']),
	];

	const forbiddenMetricsImports = ['drizzle-orm', 'better-sqlite3', 'node:fs', 'ollama', 'exceljs', 'node-cron'];

	for (const file of allFiles) {
		const isTest = file.endsWith('.test.ts') || file.endsWith('.test.tsx');
		const base = path.basename(file);
		const isHook = /\/hooks\/use[A-Z][a-zA-Z0-9]*\.ts$/.test(file);
		const isSpecial = base === '_context.tsx';
		const isKebab = /^[a-z0-9]+(-[a-z0-9]+)*(\.(test|spec))?\.(ts|tsx)$/.test(base);
		if (!isKebab && !isHook && !isSpecial) {
			errors.push(`${file} : nom de fichier attendu en kebab-case (ou useXxx.ts dans hooks/)`);
		}

		if (isTest) {
			continue;
		}
		const imports = importsOf(parseFile(file));
		for (const target of imports) {
			const isServer = target.startsWith('@server/') || target === '@server' || /(^|\/)server\//.test(target);
			const isFeature = target.startsWith('@features/') || /(^|\/)features\//.test(target);
			const isUi = target.startsWith('@ui/') || /(^|\/)ui\//.test(target);
			const isApp = target.startsWith('@app/');

			if (file.startsWith('app/') && !file.startsWith('app/api/') && isServer) {
				errors.push(`${file} : une page ne doit jamais importer server/ (${target})`);
			}
			if (file.startsWith('src/features/') && (isServer || isApp)) {
				errors.push(`${file} : une feature ne peut pas importer ${target}`);
			}
			if (file.startsWith('src/ui/') && (isServer || isFeature || isApp)) {
				errors.push(`${file} : src/ui/ ne peut pas importer ${target}`);
			}
			if (file.startsWith('src/core/') && (isServer || isFeature || isUi || isApp)) {
				errors.push(`${file} : src/core/ ne peut pas importer ${target}`);
			}
			if (file.startsWith('src/core/metrics/') && forbiddenMetricsImports.some((pkg) => target === pkg || target.startsWith(`${pkg}/`))) {
				errors.push(`${file} : src/core/metrics/ doit rester pur (import interdit : ${target})`);
			}
			if (file.startsWith('src/server/') && (isFeature || isUi || isApp)) {
				errors.push(`${file} : src/server/ ne peut pas importer ${target}`);
			}
		}
	}
	return [...errors, ...checkAccountRoutes()];
};

/**
 * Routes sans compte : authentification, état de connexion, santé du serveur et MCP (clé d'API liée à un compte).
 * Toute autre route `app/api/**` doit s'exécuter dans le compte connecté via `withAccount`.
 */
const ROUTES_WITHOUT_ACCOUNT = new Set(['app/api/auth/[...all]/route.ts', 'app/api/account/status/route.ts', 'app/api/health/route.ts', 'app/api/mcp/route.ts']);

/** Chaque méthode exportée d'une route de données doit être enveloppée par `withAccount` (isolation des comptes). */
const checkAccountRoutes = (): Array<string> => {
	const errors: Array<string> = [];
	for (const file of walk('app/api', ['route.ts'])) {
		if (ROUTES_WITHOUT_ACCOUNT.has(file)) {
			continue;
		}
		const source = readFileSync(path.join(ROOT, file), 'utf8');
		if (/^export (async )?function (GET|POST|PUT|PATCH|DELETE)\b/m.test(source)) {
			errors.push(`${file} : une méthode exportée doit être enveloppée par withAccount (export const GET = withAccount(...))`);
		}
		for (const match of source.matchAll(/^export const (GET|POST|PUT|PATCH|DELETE)[ \t]*=[ \t]*([^ \t\r\n][^\r\n]*)?$/gm)) {
			if (!(match[2] ?? '').startsWith('withAccount(')) {
				errors.push(`${file} : ${match[1] ?? ''} doit être enveloppé par withAccount`);
			}
		}
	}
	return errors;
};

/** Exécute ESLint via son binaire Node (compatible Windows et Linux sans wrapper shell). */
const runEslint = (): boolean => {
	const eslintBin = path.join(ROOT, 'node_modules/eslint/bin/eslint.js');
	const result = spawnSync(process.execPath, [eslintBin, 'app', 'src', 'scripts', 'checks', 'electron'], {stdio: 'inherit'});
	return result.status === 0;
};

/** Exécute l'ensemble des vérifications et retourne un code de sortie non nul au moindre échec. */
const main = (): void => {
	const sections: ReadonlyArray<{name: string; errors: Array<string>}> = [
		{name: 'Traductions (parité fr/en et clés utilisées)', errors: checkTranslations()},
		{name: 'Textes en dur dans le JSX', errors: checkHardcodedText()},
		{name: 'Architecture et nommage', errors: checkArchitecture()},
	];

	let failed = false;
	for (const section of sections) {
		if (section.errors.length === 0) {
			console.info(`✓ ${section.name}`);
		} else {
			failed = true;
			console.error(`✗ ${section.name} (${section.errors.length}) :`);
			for (const error of section.errors) {
				console.error(`  - ${error}`);
			}
		}
	}

	console.info('→ ESLint…');
	if (runEslint()) {
		console.info('✓ ESLint');
	} else {
		failed = true;
		console.error('✗ ESLint');
	}

	if (failed) {
		process.exitCode = 1;
	}
};

main();
