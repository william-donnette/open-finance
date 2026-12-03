import 'server-only';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {CsvImportResultDto} from '@core/interfaces/api';
import {normalizeZero, toCents} from '@core/metrics/money';
import {runChecks} from '@server/checks/run-checks';
import type {Db} from '@server/db/client';
import * as schema from '@server/db/schema';
import {BACKUP_DIR} from '@server/env';
import {ensureReferenceData, sourceIdOf} from '@server/importers/writer';
import {and, asc, eq} from 'drizzle-orm';
import {DateTime} from 'luxon';
import {currentSchemaVersion} from './backup';

/**
 * Export et réimport complet Open Finance au format CSV lisible (Excel / Calc / Sheets) :
 * - Encodage UTF-8 avec BOM (`\uFEFF`) et séparateur `;` (ouverture native dans Excel en français).
 * - Organisé en sections `[SECTION:<nom>]` avec colonnes en français, montants en euros (`1583.73`)
 *   et références par clés naturelles (`compte_cle`, `categorie`, `classe_actifs`, `etablissement`)
 *   afin de restaurer 100 % des 22 tables même sur une base vierge.
 * - Parseur RFC 4180 complet (guillemets échappés `""`, cellules multi-lignes, autodétection `;` / `,`).
 */

const UTF8_BOM = '\uFEFF';
const SEP = ';';
const FORMAT_VERSION = 1;

/** Formate un montant en centimes en euros lisibles (`1583.73`) ou chaîne vide si absent. */
const fmtEur = (cents: number | null | undefined): string =>
	cents === null || cents === undefined ? '' : normalizeZero(cents / 100, 2).toFixed(2);

/** Convertit une valeur CSV en euros (`1583.73` ou `1 583,73`) en centimes entiers. */
const parseEur = (raw: string | undefined): number | null => {
	const cleaned = (raw ?? '').replace(/\s/g, '').replace(',', '.').trim();
	if (!cleaned) {
		return null;
	}
	const num = Number(cleaned);
	return Number.isFinite(num) ? toCents(num) : null;
};

const parseNum = (raw: string | undefined): number | null => {
	const cleaned = (raw ?? '').replace(/\s/g, '').replace(',', '.').trim();
	if (!cleaned) {
		return null;
	}
	const num = Number(cleaned);
	return Number.isFinite(num) ? num : null;
};

const parseIntOrNull = (raw: string | undefined): number | null => {
	const num = parseNum(raw);
	return num === null ? null : Math.round(num);
};

const parseBool = (raw: string | undefined, fallback = false): boolean => {
	const val = (raw ?? '').trim().toLowerCase();
	if (val === 'oui' || val === 'true' || val === '1') {
		return true;
	}
	if (val === 'non' || val === 'false' || val === '0') {
		return false;
	}
	return fallback;
};

const fmtBool = (value: boolean): string => (value ? 'oui' : 'non');

const fmtVal = (value: string | number | boolean | null | undefined): string => {
	if (value === null || value === undefined) {
		return '';
	}
	if (typeof value === 'boolean') {
		return fmtBool(value);
	}
	return String(value);
};

/** Échappe une cellule selon RFC 4180 (entoure de guillemets si séparateur, guillemet ou saut de ligne). */
const escapeCell = (raw: string): string => {
	if (raw.includes(SEP) || raw.includes('"') || raw.includes('\n') || raw.includes('\r')) {
		return `"${raw.replaceAll('"', '""')}"`;
	}
	return raw;
};

const csvRow = (cells: ReadonlyArray<string | number | boolean | null | undefined>): string =>
	cells.map((cell) => escapeCell(fmtVal(cell))).join(SEP);

/** Ajoute une section complète (marqueur `[SECTION:<nom>]`, ligne d'en-têtes, puis lignes de données). */
const buildSection = (
	name: string,
	headers: ReadonlyArray<string>,
	rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>
): string => {
	const lines = [`[SECTION:${name}]`, csvRow(headers), ...rows.map(csvRow)];
	return lines.join('\r\n');
};

/**
 * Exporte l'intégralité de la base Open Finance dans un seul fichier CSV structuré et lisible.
 * Retourne le texte CSV complet (avec BOM UTF-8) ainsi que le décompte par section.
 */
export const exportAllToCsv = (db: Db): {csv: string; sections: Record<string, number>; totalRows: number} => {
	ensureReferenceData(db);

	const instRows = db.select().from(schema.institutions).orderBy(asc(schema.institutions.id)).all();
	const classRows = db.select().from(schema.assetClasses).orderBy(asc(schema.assetClasses.id)).all();
	const accRows = db.select().from(schema.accounts).orderBy(asc(schema.accounts.id)).all();
	const loanRows = db.select().from(schema.loans).orderBy(asc(schema.loans.id)).all();
	const loanSnapRows = db.select().from(schema.loanSnapshots).orderBy(asc(schema.loanSnapshots.date), asc(schema.loanSnapshots.id)).all();
	const balanceRows = db.select().from(schema.balanceSnapshots).orderBy(asc(schema.balanceSnapshots.date), asc(schema.balanceSnapshots.id)).all();
	const perfRows = db.select().from(schema.performanceSnapshots).orderBy(asc(schema.performanceSnapshots.month), asc(schema.performanceSnapshots.id)).all();
	const controlRows = db.select().from(schema.controlValues).orderBy(asc(schema.controlValues.month), asc(schema.controlValues.id)).all();
	const catRows = db.select().from(schema.categories).orderBy(asc(schema.categories.group), asc(schema.categories.name)).all();
	const txRows = db.select().from(schema.transactions).orderBy(asc(schema.transactions.date), asc(schema.transactions.id)).all();
	const planRows = db.select().from(schema.budgetPlans).orderBy(asc(schema.budgetPlans.month), asc(schema.budgetPlans.id)).all();
	const tplRows = db.select().from(schema.budgetTemplates).orderBy(asc(schema.budgetTemplates.id)).all();
	const actualRows = db.select().from(schema.budgetActuals).orderBy(asc(schema.budgetActuals.month), asc(schema.budgetActuals.id)).all();
	const summaryRows = db.select().from(schema.monthlySummaries).orderBy(asc(schema.monthlySummaries.month)).all();
	const goalRows = db.select().from(schema.goals).orderBy(asc(schema.goals.priority), asc(schema.goals.id)).all();
	const profileRows = db.select().from(schema.profile).all();
	const chatRows = db.select().from(schema.chatMessages).orderBy(asc(schema.chatMessages.id)).all();
	const alertRows = db.select().from(schema.dataAlerts).orderBy(asc(schema.dataAlerts.id)).all();
	const syncRows = db.select().from(schema.syncRuns).orderBy(asc(schema.syncRuns.id)).all();
	const reportRows = db.select().from(schema.monthlyReports).orderBy(asc(schema.monthlyReports.month)).all();
	const connRows = db.select().from(schema.bankConnections).orderBy(asc(schema.bankConnections.id)).all();
	const linkRows = db.select().from(schema.accountLinks).orderBy(asc(schema.accountLinks.id)).all();

	const instName = new Map(instRows.map((r) => [r.id, r.name]));
	const classCode = new Map(classRows.map((r) => [r.id, r.code]));
	const accById = new Map(accRows.map((r) => [r.id, r]));
	const loanById = new Map(loanRows.map((r) => [r.id, r]));
	const catById = new Map(catRows.map((r) => [r.id, r]));
	const connById = new Map(connRows.map((r) => [r.id, r]));

	const parts: Array<{name: string; headers: ReadonlyArray<string>; rows: Array<ReadonlyArray<string | number | boolean | null | undefined>>}> = [
		{
			name: 'profil',
			headers: [
				'annee_naissance',
				'situation',
				'revenu_net_mensuel_eur',
				'tolerance_risque',
				'age_retraite',
				'taux_retrait_fi',
				'definition_fi',
				'rendement_fi',
				'debut_investissement_serieux',
				'debut_salaire_similaire',
				'debut_annee',
				'taux_reference',
				'mois_precaution',
				'mois_court_terme',
				'mois_moyen_terme',
				'part_besoins',
				'part_envies',
				'part_epargne',
				'entretien_fait',
			],
			rows: profileRows.map((r) => [
				r.birthYear,
				r.situation,
				fmtEur(r.netMonthlyIncomeCents),
				r.riskTolerance,
				r.retirementAge,
				r.fiWithdrawalRate,
				r.fiDefinition,
				r.fiAssumedReturn,
				r.seriousInvestmentStart,
				r.similarSalaryStart,
				r.yearStart,
				r.referenceRate,
				r.emergencyTargetMonths,
				r.shortTermMonths,
				r.mediumTermMonths,
				r.splitNeeds,
				r.splitWants,
				r.splitSavings,
				r.interviewDone,
			]),
		},
		{
			name: 'classes_actifs',
			headers: ['code', 'libelle', 'taux_imposition', 'risque', 'rendement_net_espere', 'fenetre_valeur', 'fenetre_gain'],
			rows: classRows.map((r) => [r.code, r.label, r.taxRate, r.risk, r.expectedNetReturn, r.valueAverageWindow, r.gainAverageWindow]),
		},
		{
			name: 'etablissements',
			headers: ['nom'],
			rows: instRows.map((r) => [r.name]),
		},
		{
			name: 'comptes',
			headers: ['cle', 'nom', 'etablissement', 'classe_actifs', 'enveloppe', 'taux_annuel', 'devise', 'actif', 'manuel', 'maybe_id', 'cree_le'],
			rows: accRows.map((r) => [
				r.key,
				r.name,
				instName.get(r.institutionId) ?? '',
				classCode.get(r.assetClassId) ?? 'comptes_courants',
				r.envelope,
				r.annualRate,
				r.currency,
				r.active,
				r.manual,
				r.maybeId,
				r.createdAt,
			]),
		},
		{
			name: 'credits',
			headers: ['cle', 'nom', 'mensualite_eur', 'maybe_id', 'cree_le'],
			rows: loanRows.map((r) => [r.key, r.name, fmtEur(r.monthlyPaymentCents), r.maybeId, r.createdAt]),
		},
		{
			name: 'soldes',
			headers: ['compte_cle', 'compte_nom', 'date', 'valeur_eur', 'source', 'rang_source', 'source_id', 'importe_le'],
			rows: balanceRows.map((r) => {
				const acc = accById.get(r.accountId);
				return [acc?.key ?? '', acc?.name ?? '', r.date, fmtEur(r.valueCents), r.source, r.sourceRank, r.sourceId, r.importedAt];
			}),
		},
		{
			name: 'echeances_credits',
			headers: ['credit_cle', 'credit_nom', 'date', 'capital_restant_eur', 'projection', 'source', 'rang_source', 'source_id', 'importe_le'],
			rows: loanSnapRows.map((r) => {
				const loan = loanById.get(r.loanId);
				return [loan?.key ?? '', loan?.name ?? '', r.date, fmtEur(r.outstandingCents), r.projection, r.source, r.sourceRank, r.sourceId, r.importedAt];
			}),
		},
		{
			name: 'gains_mensuels',
			headers: ['classe_actifs', 'compte_cle', 'mois', 'gain_eur', 'source', 'rang_source', 'source_id', 'importe_le'],
			rows: perfRows.map((r) => [
				classCode.get(r.assetClassId) ?? '',
				r.accountId ? (accById.get(r.accountId)?.key ?? '') : '',
				r.month,
				fmtEur(r.gainCents),
				r.source,
				r.sourceRank,
				r.sourceId,
				r.importedAt,
			]),
		},
		{
			name: 'categories',
			headers: ['nom', 'groupe'],
			rows: catRows.map((r) => [r.name, r.group]),
		},
		{
			name: 'transactions',
			headers: ['compte_cle', 'compte_nom', 'date', 'montant_eur', 'libelle', 'categorie', 'groupe', 'type', 'external_id', 'quarantaine', 'source', 'rang_source', 'source_id', 'importe_le'],
			rows: txRows.map((r) => {
				const acc = accById.get(r.accountId);
				const cat = r.categoryId ? catById.get(r.categoryId) : undefined;
				return [
					acc?.key ?? '',
					acc?.name ?? '',
					r.date,
					fmtEur(r.amountCents),
					r.label,
					cat?.name ?? '',
					cat?.group ?? '',
					r.type,
					r.externalId,
					r.quarantined,
					r.source,
					r.sourceRank,
					r.sourceId,
					r.importedAt,
				];
			}),
		},
		{
			name: 'budget_par_defaut',
			headers: ['categorie', 'groupe', 'prevu_eur', 'mis_a_jour_le'],
			rows: tplRows.map((r) => {
				const cat = catById.get(r.categoryId);
				return [cat?.name ?? '', cat?.group ?? '', fmtEur(r.plannedCents), r.updatedAt];
			}),
		},
		{
			name: 'budget_prevu',
			headers: ['mois', 'categorie', 'groupe', 'prevu_eur', 'source'],
			rows: planRows.map((r) => {
				const cat = catById.get(r.categoryId);
				return [r.month, cat?.name ?? '', cat?.group ?? '', fmtEur(r.plannedCents), r.source];
			}),
		},
		{
			name: 'budget_reel',
			headers: ['mois', 'categorie', 'groupe', 'reel_eur', 'source'],
			rows: actualRows.map((r) => {
				const cat = catById.get(r.categoryId);
				return [r.month, cat?.name ?? '', cat?.group ?? '', fmtEur(r.actualCents), r.source];
			}),
		},
		{
			name: 'syntheses_mensuelles',
			headers: ['mois', 'salaire_eur', 'sorties_eur', 'entrees_eur', 'epargne_eur', 'rembourse_eur', 'source'],
			rows: summaryRows.map((r) => [
				r.month,
				fmtEur(r.salaryCents),
				fmtEur(r.outflowsCents),
				fmtEur(r.inflowsCents),
				fmtEur(r.savedCents),
				fmtEur(r.repaidCents),
				r.source,
			]),
		},
		{
			name: 'objectifs',
			headers: ['nom', 'type', 'description', 'cible_eur', 'date_cible', 'alloue_eur', 'comptes_cles', 'priorite', 'rendement_hypothese', 'statut', 'cree_le', 'mis_a_jour_le'],
			rows: goalRows.map((r) => [
				r.name,
				r.type,
				r.description,
				fmtEur(r.targetCents),
				r.targetDate,
				fmtEur(r.allocatedCents),
				(r.accountIds ?? []).map((id) => accById.get(id)?.key).filter(Boolean).join('|'),
				r.priority,
				r.assumedReturn,
				r.status,
				r.createdAt,
				r.updatedAt,
			]),
		},
		{
			name: 'valeurs_controle',
			headers: ['type', 'cle', 'mois', 'valeur_eur', 'source'],
			rows: controlRows.map((r) => [r.kind, r.key, r.month, fmtEur(r.valueCents), r.source]),
		},
		{
			name: 'alertes',
			headers: ['cle', 'controle', 'gravite', 'message', 'compte_cle', 'mois', 'statut', 'cree_le', 'mis_a_jour_le'],
			rows: alertRows.map((r) => [
				r.key,
				r.check,
				r.severity,
				r.message,
				r.accountId ? (accById.get(r.accountId)?.key ?? '') : '',
				r.month,
				r.status,
				r.createdAt,
				r.updatedAt,
			]),
		},
		{
			name: 'historique_synchros',
			headers: ['connecteur', 'debut', 'fin', 'statut', 'resume_json', 'erreur'],
			rows: syncRows.map((r) => [r.connector, r.startedAt, r.finishedAt, r.status, r.summary ? JSON.stringify(r.summary) : '', r.error]),
		},
		{
			name: 'rapports_mensuels',
			headers: ['mois', 'conseils', 'html', 'cree_le'],
			rows: reportRows.map((r) => [r.month, r.advice, r.html, r.createdAt]),
		},
		{
			name: 'historique_assistant',
			headers: ['mode', 'role', 'contenu', 'tool_calls_json', 'tool_name', 'cree_le'],
			rows: chatRows.map((r) => [r.mode, r.role, r.content, r.toolCalls ? JSON.stringify(r.toolCalls) : '', r.toolName, r.createdAt]),
		},
		{
			name: 'connexions_bancaires',
			headers: ['fournisseur', 'session_id', 'etablissement', 'pays', 'statut', 'valide_jusqu_au', 'derniere_synchro', 'derniere_erreur', 'cree_le', 'mis_a_jour_le'],
			rows: connRows.map((r) => [
				r.provider,
				r.sessionId,
				r.institutionName,
				r.country,
				r.status,
				r.validUntil,
				r.lastSyncedAt,
				r.lastError,
				r.createdAt,
				r.updatedAt,
			]),
		},
		{
			name: 'liens_comptes',
			headers: ['fournisseur', 'connexion_session_id', 'external_id', 'nom_externe', 'iban', 'devise', 'type_compte', 'compte_cle', 'synchro_active', 'derniere_synchro', 'cree_le'],
			rows: linkRows.map((r) => [
				r.provider,
				r.connectionId ? (connById.get(r.connectionId)?.sessionId ?? '') : '',
				r.externalId,
				r.externalName,
				r.iban,
				r.currency,
				r.accountType,
				r.accountId ? (accById.get(r.accountId)?.key ?? '') : '',
				r.syncEnabled,
				r.lastSyncedAt,
				r.createdAt,
			]),
		},
	];

	const sections: Record<string, number> = {};
	let totalRows = 0;
	for (const part of parts) {
		sections[part.name] = part.rows.length;
		totalRows += part.rows.length;
	}

	const headerComments = [
		`# OPEN-FINANCE-CSV;version=${FORMAT_VERSION};schema_version=${currentSchemaVersion()};exported_at=${new Date().toISOString()}`,
		'# Export complet Open Finance (UTF-8 BOM, separateur ";", montants en euros). Reimportable integralement dans Import ou via CLI.',
	].join('\r\n');

	const body = parts.map((part) => buildSection(part.name, part.headers, part.rows)).join('\r\n\r\n');
	return {csv: `${UTF8_BOM}${headerComments}\r\n\r\n${body}\r\n`, sections, totalRows};
};

/** Écrit l'export CSV complet sur disque et renvoie son chemin absolu. */
export const exportCsvToFile = (db: Db, destination?: string): string => {
	const file = path.resolve(destination ?? path.join(BACKUP_DIR, `open-finance-${DateTime.now().toISODate()}.csv`));
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, exportAllToCsv(db).csv, 'utf8');
	return file;
};

/** Parseur CSV RFC 4180 complet : gère les champs entre guillemets, guillemets doublés et sauts de ligne internes. */
const parseCsvRecords = (input: string, delimiter: string): Array<Array<string>> => {
	const text = input.replace(/^\uFEFF/, '');
	const records: Array<Array<string>> = [];
	let row: Array<string> = [];
	let field = '';
	let inQuotes = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i] ?? '';
		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
				} else {
					inQuotes = false;
				}
			} else {
				field += ch;
			}
			continue;
		}
		if (ch === '"') {
			inQuotes = true;
		} else if (ch === delimiter) {
			row.push(field);
			field = '';
		} else if (ch === '\r') {
			if (text[i + 1] === '\n') {
				i++;
			}
			row.push(field);
			records.push(row);
			row = [];
			field = '';
		} else if (ch === '\n') {
			row.push(field);
			records.push(row);
			row = [];
			field = '';
		} else {
			field += ch;
		}
	}
	if (field.length > 0 || row.length > 0) {
		row.push(field);
		records.push(row);
	}
	return records;
};

/** Détecte le séparateur (`;` par défaut ou `,` si le fichier a été réenregistré en CSV virgule). */
const detectDelimiter = (content: string): string => {
	const firstDataLine = content
		.replace(/^\uFEFF/, '')
		.split(/\r?\n/)
		.find((line) => line.trim() && !line.trim().startsWith('#') && !line.trim().startsWith('[SECTION:'));
	if (!firstDataLine) {
		return ';';
	}
	const semicolons = (firstDataLine.match(/;/g) ?? []).length;
	const commas = (firstDataLine.match(/,/g) ?? []).length;
	return commas > semicolons ? ',' : ';';
};

/** Découpe le CSV multi-sections en dictionnaire `{section -> liste d'objets {colonne: valeur}}`. */
const parseSections = (content: string): Map<string, Array<Record<string, string>>> => {
	const delimiter = detectDelimiter(content);
	const records = parseCsvRecords(content, delimiter);
	const sections = new Map<string, Array<Record<string, string>>>();
	let currentSection: string | null = null;
	let headers: Array<string> | null = null;

	for (const record of records) {
		const firstCell = (record[0] ?? '').trim();
		const isEmpty = record.every((cell) => cell.trim() === '');
		if (isEmpty) {
			continue;
		}
		if (firstCell.startsWith('#')) {
			continue;
		}
		const marker = /^\[SECTION:([a-z0-9_]+)\]$/i.exec(firstCell);
		if (marker?.[1]) {
			currentSection = marker[1].toLowerCase();
			headers = null;
			if (!sections.has(currentSection)) {
				sections.set(currentSection, []);
			}
			continue;
		}
		if (!currentSection) {
			continue;
		}
		if (!headers) {
			headers = record.map((h) => h.trim().toLowerCase());
			continue;
		}
		const obj: Record<string, string> = {};
		headers.forEach((header, idx) => {
			if (header) {
				obj[header] = record[idx] ?? '';
			}
		});
		sections.get(currentSection)?.push(obj);
	}
	return sections;
};

/**
 * Réinsère l'intégralité des données depuis un export CSV Open Finance.
 * - `replace = false` (défaut) : fusion idempotente sans supprimer l'existant ;
 * - `replace = true` : vide les tables dans une transaction atomique et restaure 100 % du CSV ;
 * - `dryRun = true` : analyse et simule l'import dans une transaction annulée (aucune écriture).
 */
export const importAllFromCsv = (
	db: Db,
	csvContent: string,
	{dryRun = false, replace = false}: {dryRun?: boolean; replace?: boolean} = {}
): CsvImportResultDto => {
	const sections = parseSections(csvContent);
	if (sections.size === 0) {
		throw new Error("Fichier CSV non reconnu : aucune section '[SECTION:...]' Open Finance détectée.");
	}

	const warnings: Array<string> = [];
	const bySection: Record<string, number> = {};
	let imported = 0;
	let skipped = 0;

	const countSection = (name: string): void => {
		bySection[name] = (bySection[name] ?? 0) + 1;
		imported++;
	};

	const ABORT = Symbol('DRY_RUN_ROLLBACK');

	try {
		db.transaction((tx) => {
			if (replace) {
				// Suppression en ordre inverse des clés étrangères
				const clearOrder = [
					schema.accountLinks,
					schema.bankConnections,
					schema.monthlyReports,
					schema.syncRuns,
					schema.dataAlerts,
					schema.chatMessages,
					schema.goals,
					schema.monthlySummaries,
					schema.budgetActuals,
					schema.budgetTemplates,
					schema.budgetPlans,
					schema.transactions,
					schema.categories,
					schema.controlValues,
					schema.performanceSnapshots,
					schema.balanceSnapshots,
					schema.loanSnapshots,
					schema.loans,
					schema.accounts,
					schema.assetClasses,
					schema.institutions,
					schema.profile,
				];
				for (const table of clearOrder) {
					tx.delete(table).run();
				}
			}

			// 1. Classes d'actifs
			for (const row of sections.get('classes_actifs') ?? []) {
				if (!row.code) {
					skipped++;
					continue;
				}
				const values = {
					code: row.code,
					label: row.libelle || row.code,
					taxRate: parseNum(row.taux_imposition) ?? 0,
					risk: parseIntOrNull(row.risque) ?? 0,
					expectedNetReturn: parseNum(row.rendement_net_espere) ?? 0,
					valueAverageWindow: row.fenetre_valeur || 'depuis_investissement_serieux',
					gainAverageWindow: row.fenetre_gain || 'depuis_investissement_serieux',
				};
				tx.insert(schema.assetClasses).values(values).onConflictDoUpdate({target: schema.assetClasses.code, set: values}).run();
				countSection('classes_actifs');
			}

			// 2. Profil
			const profileList = sections.get('profil') ?? [];
			if (profileList[0]) {
				const row = profileList[0];
				const values = {
					id: 1,
					birthYear: parseIntOrNull(row.annee_naissance),
					situation: row.situation || null,
					netMonthlyIncomeCents: parseEur(row.revenu_net_mensuel_eur),
					riskTolerance: row.tolerance_risque || 'equilibre',
					retirementAge: parseIntOrNull(row.age_retraite),
					fiWithdrawalRate: parseNum(row.taux_retrait_fi) ?? 0.04,
					fiDefinition: row.definition_fi || 'regle_4_pourcent',
					fiAssumedReturn: parseNum(row.rendement_fi) ?? 0.05,
					seriousInvestmentStart: row.debut_investissement_serieux || '2025-01-01',
					similarSalaryStart: row.debut_salaire_similaire || '2025-01-01',
					yearStart: row.debut_annee || '2026-01-01',
					referenceRate: parseNum(row.taux_reference) ?? 0.017,
					emergencyTargetMonths: parseIntOrNull(row.mois_precaution) ?? 3,
					shortTermMonths: parseIntOrNull(row.mois_court_terme) ?? 24,
					mediumTermMonths: parseIntOrNull(row.mois_moyen_terme) ?? 60,
					splitNeeds: parseNum(row.part_besoins) ?? 0.5,
					splitWants: parseNum(row.part_envies) ?? 0.3,
					splitSavings: parseNum(row.part_epargne) ?? 0.2,
					interviewDone: parseBool(row.entretien_fait, false),
				};
				tx.insert(schema.profile).values(values).onConflictDoUpdate({target: schema.profile.id, set: values}).run();
				countSection('profil');
			} else {
				tx.insert(schema.profile).values({id: 1}).onConflictDoNothing().run();
			}

			// 3. Établissements
			const ensureInst = (name: string): number => {
				const clean = name.trim() || 'Autre';
				tx.insert(schema.institutions).values({name: clean}).onConflictDoNothing().run();
				return tx.select({id: schema.institutions.id}).from(schema.institutions).where(eq(schema.institutions.name, clean)).get()!.id;
			};
			for (const row of sections.get('etablissements') ?? []) {
				if (!row.nom) {
					skipped++;
					continue;
				}
				ensureInst(row.nom);
				countSection('etablissements');
			}

			const classIdByCode = new Map(tx.select().from(schema.assetClasses).all().map((c) => [c.code, c.id]));
			const resolveClassId = (code: string): number => {
				const existing = classIdByCode.get(code);
				if (existing) {
					return existing;
				}
				const created = tx.insert(schema.assetClasses).values({code: code || 'comptes_courants', label: code || 'Comptes courants'}).onConflictDoNothing().returning({id: schema.assetClasses.id}).get();
				const id = created?.id ?? tx.select({id: schema.assetClasses.id}).from(schema.assetClasses).where(eq(schema.assetClasses.code, code || 'comptes_courants')).get()!.id;
				classIdByCode.set(code, id);
				return id;
			};

			// 4. Comptes
			for (const row of sections.get('comptes') ?? []) {
				if (!row.cle || !row.nom) {
					skipped++;
					continue;
				}
				const values = {
					key: row.cle,
					name: row.nom,
					institutionId: ensureInst(row.etablissement || row.nom),
					assetClassId: resolveClassId(row.classe_actifs || 'comptes_courants'),
					envelope: row.enveloppe || 'courant',
					annualRate: parseNum(row.taux_annuel),
					currency: row.devise || 'EUR',
					active: parseBool(row.actif, true),
					manual: parseBool(row.manuel, false),
					maybeId: row.maybe_id || null,
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
				};
				tx.insert(schema.accounts).values(values).onConflictDoUpdate({target: schema.accounts.key, set: values}).run();
				countSection('comptes');
			}
			const accountIdByKey = new Map(tx.select({id: schema.accounts.id, key: schema.accounts.key}).from(schema.accounts).all().map((a) => [a.key, a.id]));

			// 5. Crédits
			for (const row of sections.get('credits') ?? []) {
				if (!row.cle || !row.nom) {
					skipped++;
					continue;
				}
				const values = {
					key: row.cle,
					name: row.nom,
					monthlyPaymentCents: parseEur(row.mensualite_eur),
					maybeId: row.maybe_id || null,
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
				};
				tx.insert(schema.loans).values(values).onConflictDoUpdate({target: schema.loans.key, set: values}).run();
				countSection('credits');
			}
			const loanIdByKey = new Map(tx.select({id: schema.loans.id, key: schema.loans.key}).from(schema.loans).all().map((l) => [l.key, l.id]));

			// 6. Soldes
			for (const row of sections.get('soldes') ?? []) {
				const accountId = accountIdByKey.get(row.compte_cle ?? '');
				const valueCents = parseEur(row.valeur_eur);
				if (!accountId || !row.date || valueCents === null) {
					warnings.push(`Solde ignoré (compte « ${row.compte_cle ?? ''} » ou date/montant invalide).`);
					skipped++;
					continue;
				}
				const source = row.source || 'import:csv';
				const values = {
					accountId,
					date: row.date,
					valueCents,
					source,
					sourceRank: parseIntOrNull(row.rang_source) ?? 2,
					sourceId: row.source_id || sourceIdOf('csv-balance', accountId, row.date, source),
					...(row.importe_le ? {importedAt: row.importe_le} : {}),
				};
				tx.insert(schema.balanceSnapshots)
					.values(values)
					.onConflictDoUpdate({target: [schema.balanceSnapshots.accountId, schema.balanceSnapshots.date], set: values})
					.run();
				countSection('soldes');
			}

			// 7. Échéances de crédits
			for (const row of sections.get('echeances_credits') ?? []) {
				const loanId = loanIdByKey.get(row.credit_cle ?? '');
				const outstandingCents = parseEur(row.capital_restant_eur);
				if (!loanId || !row.date || outstandingCents === null) {
					skipped++;
					continue;
				}
				const source = row.source || 'import:csv';
				const values = {
					loanId,
					date: row.date,
					outstandingCents,
					projection: parseBool(row.projection, false),
					source,
					sourceRank: parseIntOrNull(row.rang_source) ?? 2,
					sourceId: row.source_id || sourceIdOf('csv-loan', loanId, row.date, source),
					...(row.importe_le ? {importedAt: row.importe_le} : {}),
				};
				tx.insert(schema.loanSnapshots)
					.values(values)
					.onConflictDoUpdate({target: [schema.loanSnapshots.loanId, schema.loanSnapshots.date], set: values})
					.run();
				countSection('echeances_credits');
			}

			// 8. Gains mensuels
			for (const row of sections.get('gains_mensuels') ?? []) {
				const gainCents = parseEur(row.gain_eur);
				if (!row.classe_actifs || !row.mois || gainCents === null) {
					skipped++;
					continue;
				}
				const assetClassId = resolveClassId(row.classe_actifs);
				const accountId = row.compte_cle ? (accountIdByKey.get(row.compte_cle) ?? null) : null;
				const source = row.source || 'import:csv';
				const values = {
					assetClassId,
					accountId,
					month: row.mois,
					gainCents,
					source,
					sourceRank: parseIntOrNull(row.rang_source) ?? 2,
					sourceId: row.source_id || sourceIdOf('csv-gain', row.classe_actifs, row.compte_cle ?? '', row.mois, source),
					...(row.importe_le ? {importedAt: row.importe_le} : {}),
				};
				tx.insert(schema.performanceSnapshots).values(values).onConflictDoUpdate({target: schema.performanceSnapshots.sourceId, set: values}).run();
				countSection('gains_mensuels');
			}

			// 9. Catégories
			const ensureCat = (name: string, group?: string): number => {
				const clean = name.trim();
				const grp = group?.trim() || 'besoins';
				tx.insert(schema.categories).values({name: clean, group: grp}).onConflictDoUpdate({target: schema.categories.name, set: {group: grp}}).run();
				return tx.select({id: schema.categories.id}).from(schema.categories).where(eq(schema.categories.name, clean)).get()!.id;
			};
			for (const row of sections.get('categories') ?? []) {
				if (!row.nom) {
					skipped++;
					continue;
				}
				ensureCat(row.nom, row.groupe);
				countSection('categories');
			}

			// 10. Transactions
			for (const row of sections.get('transactions') ?? []) {
				const accountId = accountIdByKey.get(row.compte_cle ?? '');
				const amountCents = parseEur(row.montant_eur);
				if (!accountId || !row.date || amountCents === null) {
					warnings.push(`Transaction ignorée (compte « ${row.compte_cle ?? ''} » ou date/montant invalide).`);
					skipped++;
					continue;
				}
				const categoryId = row.categorie?.trim() ? ensureCat(row.categorie, row.groupe) : null;
				const source = row.source || 'import:csv';
				const label = row.libelle ?? '';
				const values = {
					accountId,
					date: row.date,
					amountCents,
					label,
					categoryId,
					type: row.type || (amountCents >= 0 ? 'revenu' : 'depense'),
					externalId: row.external_id || null,
					quarantined: parseBool(row.quarantaine, false),
					source,
					sourceRank: parseIntOrNull(row.rang_source) ?? 2,
					sourceId: row.source_id || sourceIdOf('csv-tx', accountId, row.date, amountCents, label, source),
					...(row.importe_le ? {importedAt: row.importe_le} : {}),
				};
				tx.insert(schema.transactions).values(values).onConflictDoUpdate({target: schema.transactions.sourceId, set: values}).run();
				countSection('transactions');
			}

			// 11. Budget par défaut
			for (const row of sections.get('budget_par_defaut') ?? []) {
				const plannedCents = parseEur(row.prevu_eur);
				if (!row.categorie || plannedCents === null) {
					skipped++;
					continue;
				}
				const categoryId = ensureCat(row.categorie, row.groupe);
				const values = {categoryId, plannedCents, ...(row.mis_a_jour_le ? {updatedAt: row.mis_a_jour_le} : {})};
				tx.insert(schema.budgetTemplates).values(values).onConflictDoUpdate({target: schema.budgetTemplates.categoryId, set: values}).run();
				countSection('budget_par_defaut');
			}

			// 12. Budget prévu par mois
			for (const row of sections.get('budget_prevu') ?? []) {
				const plannedCents = parseEur(row.prevu_eur);
				if (!row.mois || !row.categorie || plannedCents === null) {
					skipped++;
					continue;
				}
				const categoryId = ensureCat(row.categorie, row.groupe);
				const values = {month: row.mois, categoryId, plannedCents, source: row.source || 'saisie'};
				tx.insert(schema.budgetPlans)
					.values(values)
					.onConflictDoUpdate({target: [schema.budgetPlans.month, schema.budgetPlans.categoryId], set: values})
					.run();
				countSection('budget_prevu');
			}

			// 13. Budget réel par mois
			for (const row of sections.get('budget_reel') ?? []) {
				const actualCents = parseEur(row.reel_eur);
				if (!row.mois || !row.categorie || actualCents === null) {
					skipped++;
					continue;
				}
				const categoryId = ensureCat(row.categorie, row.groupe);
				const values = {month: row.mois, categoryId, actualCents, source: row.source || 'import:csv'};
				tx.insert(schema.budgetActuals)
					.values(values)
					.onConflictDoUpdate({target: [schema.budgetActuals.month, schema.budgetActuals.categoryId], set: values})
					.run();
				countSection('budget_reel');
			}

			// 14. Synthèses mensuelles
			for (const row of sections.get('syntheses_mensuelles') ?? []) {
				if (!row.mois) {
					skipped++;
					continue;
				}
				const values = {
					month: row.mois,
					salaryCents: parseEur(row.salaire_eur) ?? 0,
					outflowsCents: parseEur(row.sorties_eur) ?? 0,
					inflowsCents: parseEur(row.entrees_eur) ?? 0,
					savedCents: parseEur(row.epargne_eur) ?? 0,
					repaidCents: parseEur(row.rembourse_eur) ?? 0,
					source: row.source || 'import:csv',
				};
				tx.insert(schema.monthlySummaries).values(values).onConflictDoUpdate({target: schema.monthlySummaries.month, set: values}).run();
				countSection('syntheses_mensuelles');
			}

			// 15. Objectifs
			for (const row of sections.get('objectifs') ?? []) {
				if (!row.nom || !row.date_cible) {
					skipped++;
					continue;
				}
				const accountIds = (row.comptes_cles ?? '')
					.split('|')
					.map((key) => accountIdByKey.get(key.trim()))
					.filter((id): id is number => id !== undefined);
				const values = {
					name: row.nom,
					type: row.type || 'autre',
					description: row.description || null,
					targetCents: parseEur(row.cible_eur),
					targetDate: row.date_cible,
					allocatedCents: parseEur(row.alloue_eur) ?? 0,
					accountIds,
					priority: parseIntOrNull(row.priorite) ?? 3,
					assumedReturn: parseNum(row.rendement_hypothese) ?? 0,
					status: row.statut || 'actif',
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
					...(row.mis_a_jour_le ? {updatedAt: row.mis_a_jour_le} : {}),
				};
				const existing = tx
					.select({id: schema.goals.id})
					.from(schema.goals)
					.where(and(eq(schema.goals.name, values.name), eq(schema.goals.targetDate, values.targetDate)))
					.get();
				if (existing) {
					tx.update(schema.goals).set(values).where(eq(schema.goals.id, existing.id)).run();
				} else {
					tx.insert(schema.goals).values(values).run();
				}
				countSection('objectifs');
			}

			// 16. Valeurs de contrôle
			for (const row of sections.get('valeurs_controle') ?? []) {
				const valueCents = parseEur(row.valeur_eur);
				if (!row.type || !row.cle || !row.mois || valueCents === null) {
					skipped++;
					continue;
				}
				const values = {kind: row.type, key: row.cle, month: row.mois, valueCents, source: row.source || 'import:csv'};
				tx.insert(schema.controlValues)
					.values(values)
					.onConflictDoUpdate({target: [schema.controlValues.kind, schema.controlValues.key, schema.controlValues.month], set: values})
					.run();
				countSection('valeurs_controle');
			}

			// 17. Alertes
			for (const row of sections.get('alertes') ?? []) {
				if (!row.cle || !row.controle) {
					skipped++;
					continue;
				}
				const values = {
					key: row.cle,
					check: row.controle,
					severity: row.gravite || 'info',
					message: row.message ?? '',
					accountId: row.compte_cle ? (accountIdByKey.get(row.compte_cle) ?? null) : null,
					month: row.mois || null,
					status: row.statut || 'ouverte',
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
					...(row.mis_a_jour_le ? {updatedAt: row.mis_a_jour_le} : {}),
				};
				tx.insert(schema.dataAlerts).values(values).onConflictDoUpdate({target: schema.dataAlerts.key, set: values}).run();
				countSection('alertes');
			}

			// 18. Historique des synchros
			for (const row of sections.get('historique_synchros') ?? []) {
				if (!row.connecteur || !row.debut) {
					skipped++;
					continue;
				}
				const existing = tx
					.select({id: schema.syncRuns.id})
					.from(schema.syncRuns)
					.where(and(eq(schema.syncRuns.connector, row.connecteur), eq(schema.syncRuns.startedAt, row.debut)))
					.get();
				if (!existing) {
					tx.insert(schema.syncRuns)
						.values({
							connector: row.connecteur,
							startedAt: row.debut,
							finishedAt: row.fin || null,
							status: row.statut || 'succes',
							summary: row.resume_json ? (JSON.parse(row.resume_json) as Record<string, number>) : null,
							error: row.erreur || null,
						})
						.run();
				}
				countSection('historique_synchros');
			}

			// 19. Rapports mensuels
			for (const row of sections.get('rapports_mensuels') ?? []) {
				if (!row.mois || !row.html) {
					skipped++;
					continue;
				}
				const values = {
					month: row.mois,
					advice: row.conseils || null,
					html: row.html,
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
				};
				tx.insert(schema.monthlyReports).values(values).onConflictDoUpdate({target: schema.monthlyReports.month, set: values}).run();
				countSection('rapports_mensuels');
			}

			// 20. Historique de l'assistant
			for (const row of sections.get('historique_assistant') ?? []) {
				if (!row.mode || !row.role) {
					skipped++;
					continue;
				}
				const existing =
					!replace && row.cree_le
						? tx
								.select({id: schema.chatMessages.id})
								.from(schema.chatMessages)
								.where(
									and(
										eq(schema.chatMessages.mode, row.mode),
										eq(schema.chatMessages.role, row.role),
										eq(schema.chatMessages.createdAt, row.cree_le),
										eq(schema.chatMessages.content, row.contenu ?? '')
									)
								)
								.get()
						: undefined;
				if (!existing) {
					tx.insert(schema.chatMessages)
						.values({
							mode: row.mode,
							role: row.role,
							content: row.contenu ?? '',
							toolCalls: row.tool_calls_json ? (JSON.parse(row.tool_calls_json) as Array<{name: string; arguments: Record<string, unknown>}>) : null,
							toolName: row.tool_name || null,
							...(row.cree_le ? {createdAt: row.cree_le} : {}),
						})
						.run();
				}
				countSection('historique_assistant');
			}

			// 21. Connexions bancaires
			for (const row of sections.get('connexions_bancaires') ?? []) {
				if (!row.fournisseur || !row.session_id) {
					skipped++;
					continue;
				}
				const values = {
					provider: row.fournisseur,
					sessionId: row.session_id,
					institutionName: row.etablissement || 'Banque',
					country: row.pays || null,
					status: row.statut || 'active',
					validUntil: row.valide_jusqu_au || null,
					lastSyncedAt: row.derniere_synchro || null,
					lastError: row.derniere_erreur || null,
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
					...(row.mis_a_jour_le ? {updatedAt: row.mis_a_jour_le} : {}),
				};
				tx.insert(schema.bankConnections).values(values).onConflictDoUpdate({target: schema.bankConnections.sessionId, set: values}).run();
				countSection('connexions_bancaires');
			}
			const connIdBySession = new Map(tx.select({id: schema.bankConnections.id, sessionId: schema.bankConnections.sessionId}).from(schema.bankConnections).all().map((c) => [c.sessionId, c.id]));

			// 22. Liens de comptes
			for (const row of sections.get('liens_comptes') ?? []) {
				if (!row.fournisseur || !row.external_id) {
					skipped++;
					continue;
				}
				const values = {
					provider: row.fournisseur,
					connectionId: row.connexion_session_id ? (connIdBySession.get(row.connexion_session_id) ?? null) : null,
					externalId: row.external_id,
					externalName: row.nom_externe || row.external_id,
					iban: row.iban || null,
					currency: row.devise || 'EUR',
					accountType: row.type_compte || null,
					accountId: row.compte_cle ? (accountIdByKey.get(row.compte_cle) ?? null) : null,
					syncEnabled: parseBool(row.synchro_active, true),
					lastSyncedAt: row.derniere_synchro || null,
					...(row.cree_le ? {createdAt: row.cree_le} : {}),
				};
				tx.insert(schema.accountLinks)
					.values(values)
					.onConflictDoUpdate({target: [schema.accountLinks.provider, schema.accountLinks.externalId], set: values})
					.run();
				countSection('liens_comptes');
			}

			if (dryRun) {
				throw ABORT;
			}
		});
	} catch (error) {
		if (error !== ABORT) {
			throw error;
		}
	}

	if (!dryRun) {
		ensureReferenceData(db);
		runChecks(db);
	}
	return {dryRun, replace, imported, skipped, bySection, warnings};
};

/** Importe un fichier CSV complet depuis le disque. */
export const importCsvFromFile = (db: Db, file: string, options: {dryRun?: boolean; replace?: boolean} = {}): CsvImportResultDto =>
	importAllFromCsv(db, readFileSync(file, 'utf8'), options);
