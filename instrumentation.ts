/**
 * Démarrage du serveur Next : ouvre la base de chaque compte (migrations, données de référence), relance la lecture des documents interrompue par un arrêt,
 * réapplique les règles de catégorisation aux opérations automatiques, puis lance le planificateur.
 * Uniquement dans le runtime Node (pas dans le runtime edge).
 */
export async function register(): Promise<void> {
	if (process.env.NEXT_RUNTIME !== 'nodejs') {
		return;
	}
	const {authEnabled} = await import('@server/tenancy/account-context');
	if (authEnabled()) {
		// Mode multi-comptes : base des comptes créée et migrée au démarrage, AUTH_SECRET vérifié tout de suite
		const {getAuthState} = await import('@server/auth/auth');
		await getAuthState();
	}
	const {startScheduler} = await import('@server/scheduler/start');
	const {resumePendingReads} = await import('@server/documents/queue');
	// La reprise ouvre la base de chaque compte, ce qui applique les migrations et les données de référence
	resumePendingReads();
	// Règles de catégorisation mises à jour : appliquées aux opérations automatiques déjà importées
	const {accountsWithData, runAsAccount} = await import('@server/tenancy/account-context');
	const {getDb} = await import('@server/db/client');
	const {recategorizeTransactions} = await import('@server/services/categorization');
	for (const account of accountsWithData()) {
		try {
			runAsAccount(account, () => recategorizeTransactions(getDb()));
		} catch (error) {
			console.error('Recatégorisation au démarrage en échec :', error);
		}
	}
	startScheduler();
}
