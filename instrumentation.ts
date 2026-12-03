/**
 * Démarrage du serveur Next : ouvre la base (migrations) puis lance le planificateur.
 * Uniquement dans le runtime Node (pas dans le runtime edge).
 */
export async function register(): Promise<void> {
	if (process.env.NEXT_RUNTIME !== 'nodejs') {
		return;
	}
	const {getDb} = await import('@server/db/client');
	const {ensureReferenceData} = await import('@server/importers/writer');
	const {startScheduler} = await import('@server/scheduler/start');
	ensureReferenceData(getDb());
	startScheduler();
}
