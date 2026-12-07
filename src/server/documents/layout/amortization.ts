import 'server-only';
import {checkSchedule, type ScheduleRow} from '@core/metrics/amortization';
import type {PdfPage} from '@server/documents/pdf-text';
import {accountNumberOf, institutionOf} from './identity';
import {dateMatches, decimalOf, moneyOf, normalize} from './tokens';

export interface LoanSchedule {
	readonly institution: string;
	/** Numéro de prêt ou de contrat imprimé, s'il existe */
	readonly reference: string | null;
	/** Taux annuel imprimé (TAEG de préférence, sinon taux nominal), en décimal */
	readonly annualRate: number | null;
	readonly monthlyPaymentCents: number | null;
	readonly rows: ReadonlyArray<ScheduleRow>;
}

/** En-tête d'un tableau d'amortissement : une colonne de capital restant dû. */
const HEADER_RE = /RESTANT|CAPITAL DU\b|CAPITAL RESTANT|SOLDE DU CAPITAL/;
const RATE_RE = /(TAEG|TAUX ANNUEL EFFECTIF GLOBAL|TAUX DEBITEUR|TAUX NOMINAL|TAUX)[^\d\n]{0,40}(\d{1,2}[,.]\d{1,4})\s*%/g;
const REFERENCE_RE = /(?:N° DE (?:PRET|CONTRAT|DOSSIER)|NUMERO DE (?:PRET|CONTRAT|DOSSIER)|(?:PRET|CONTRAT|DOSSIER) N°)\s*:?\s*([A-Z0-9][A-Z0-9 -]{4,24}[A-Z0-9])/;

/**
 * Lit un tableau d'amortissement (offre de prêt, échéancier) : à partir d'un en-tête mentionnant le capital restant dû,
 * chaque ligne datée portant au moins 3 montants est une échéance. Aucune colonne n'est supposée : le contrôle
 * (`checkSchedule`) retrouve l'échéance et le capital remboursé parmi les montants imprimés. `null` si le tableau
 * n'est pas vérifié au centime : le document reste alors seulement archivé.
 */
export const readAmortizationTable = (pages: ReadonlyArray<PdfPage>): LoanSchedule | null => {
	const lines = pages.flatMap((page) => page.lines);
	const headerIndex = lines.findIndex((line) => HEADER_RE.test(normalize(line.text)));
	if (headerIndex < 0) {
		return null;
	}
	const input = lines.slice(headerIndex + 1).flatMap((line) => {
		const date = dateMatches(line.text)[0]?.iso;
		const amounts = moneyOf(line)
			.map((token) => token.cents)
			.filter((cents): cents is number => cents !== null && cents >= 0);
		return date && amounts.length >= 3 ? [{date, amountsCents: amounts}] : [];
	});
	const check = checkSchedule(input);
	if (!check.verified) {
		return null;
	}
	const text = normalize(lines.map((line) => line.text).join('\n'));
	const rates = [...text.matchAll(RATE_RE)].map((match) => ({kind: match[1] ?? '', value: decimalOf(match[2] ?? '') / 100})).filter((rate) => rate.value > 0 && rate.value < 0.3);
	const rate = rates.find((r) => r.kind.startsWith('TAEG') || r.kind.includes('EFFECTIF')) ?? rates[0];
	return {
		institution: institutionOf(pages),
		reference: REFERENCE_RE.exec(text)?.[1]?.replace(/\s/g, '') ?? accountNumberOf(text),
		annualRate: rate?.value ?? null,
		monthlyPaymentCents: check.monthlyPaymentCents,
		rows: check.rows,
	};
};
