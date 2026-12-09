import {openDatabase} from '@server/db/client';
import {seedDemo} from '@server/importers/seed-demo';
import {ensureReferenceData} from '@server/importers/writer';
import {getMonthlyReport, listMonthlyReports} from './monthly';
import {DateTime} from 'luxon';

const TODAY = DateTime.fromISO('2026-12-06');

describe('rapports mensuels', () => {
	it('liste tous les mois avec données et génère un rapport HTML détaillé', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);
		seedDemo(db, TODAY);

		const months = listMonthlyReports(db, TODAY);
		expect(months.length).toBeGreaterThan(12);
		expect(months[0]?.month).toBe('2026-12');
		expect(months[0]?.netFlowCents).toBe((months[0]?.inflowsCents ?? 0) - (months[0]?.outflowsCents ?? 0));

		const report = getMonthlyReport(db, '2026-11', TODAY);
		expect(report.month).toBe('2026-11');
		expect(report.html).toContain('<!DOCTYPE html>');
		expect(report.html).toContain('2026');
		expect(report.html).toContain('Patrimoine');
		expect(report.html).toContain('Variation du patrimoine brut');
	});

	it('renvoie une liste vide sans données et rejette un mois invalide', () => {
		const {db} = openDatabase(':memory:');
		ensureReferenceData(db);

		expect(listMonthlyReports(db, TODAY)).toEqual([]);
		expect(() => getMonthlyReport(db, '2026-13', TODAY)).toThrow();
	});
});
