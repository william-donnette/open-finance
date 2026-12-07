import {API_URL} from '@config';
import type {CsvImportResultDto} from '@core/interfaces/api';
import {useNotification, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';

export interface CsvImportState {
	readonly result: CsvImportResultDto | null;
	readonly isRunning: boolean;
	readonly run: (file: File, options: {dryRun: boolean; replace: boolean}) => Promise<void>;
	readonly reset: () => void;
}

/** Envoi d'un export CSV complet à `/api/import/csv` (aperçu ou réinsertion complète/fusion). */
export const useCsvImport = (): CsvImportState => {
	const translate = useTranslate();
	const {open} = useNotification();
	const queryClient = useQueryClient();
	const [result, setResult] = useState<CsvImportResultDto | null>(null);
	const [isRunning, setRunning] = useState(false);

	const run = async (file: File, {dryRun, replace}: {dryRun: boolean; replace: boolean}): Promise<void> => {
		const body = new FormData();
		body.append('file', file);
		body.append('dryRun', String(dryRun));
		body.append('replace', String(replace));
		setRunning(true);
		try {
			const response = await fetch(`${API_URL}/import/csv`, {method: 'POST', body});
			const payload = (await response.json()) as CsvImportResultDto & {message?: string};
			if (!response.ok) {
				open?.({type: 'error', message: translate('settings.csvFailed'), description: payload.message});
				return;
			}
			setResult(payload);
			if (!dryRun) {
				open?.({type: 'success', message: translate('settings.csvDone', {imported: payload.imported})});
				await queryClient.invalidateQueries();
			}
		} finally {
			setRunning(false);
		}
	};

	return {result, isRunning, run, reset: () => setResult(null)};
};
