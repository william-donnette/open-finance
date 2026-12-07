/**
 * Après `next build` :
 * 1. retire du build autonome les fichiers `.env` que Next y recopie (voir la documentation `output: 'standalone'`) :
 *    le serveur reçoit sa configuration par l'environnement (Docker, version de bureau) ;
 * 2. échoue si des données personnelles ou des secrets y figurent encore (base, sauvegardes, documents) : un accès
 *    disque à chemin dynamique non marqué `turbopackIgnore` ferait tracer tout le projet, `data/` compris.
 */
import {existsSync, readdirSync, rmSync} from 'node:fs';
import path from 'node:path';

const standalone = path.join(process.cwd(), '.next', 'standalone');
for (const file of ['.env', '.env.production', '.env.local']) {
	rmSync(path.join(standalone, file), {force: true});
}

const FORBIDDEN_DIRS = ['data', 'backups', 'coverage', 'src', 'docs'];
const FORBIDDEN_FILES = /(^\.env(\..*)?$)|\.db(-wal|-shm)?$|\.ofbak$|\.pem$/;
const problems = FORBIDDEN_DIRS.filter((dir) => existsSync(path.join(standalone, dir)));
const visit = (dir) => {
	for (const entry of readdirSync(dir, {withFileTypes: true})) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory() && entry.name !== 'node_modules') {
			visit(full);
		} else if (entry.isFile() && FORBIDDEN_FILES.test(entry.name)) {
			problems.push(path.relative(standalone, full));
		}
	}
};
if (existsSync(standalone)) {
	visit(standalone);
}
if (problems.length > 0) {
	console.error(
		`Build autonome refusé : fichiers du projet ou données personnelles tracés (${problems.join(', ')}).\n` +
			'Cherchez « Dynamic filesystem access » dans la sortie de next build et ajoutez /* turbopackIgnore: true */ à l’accès signalé.'
	);
	process.exit(1);
}
