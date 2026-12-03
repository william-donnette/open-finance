import {API_URL} from '@config';
import type {ImportResultDto} from '@core/interfaces/api';
import {useNotification, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';

export type ImportKind = 'banque' | 'budget';

export interface FileImport {
	readonly preview: ImportResultDto | null;
	readonly isRunning: boolean;
	/** Aperçu (`dryRun`) puis, une fois confirmé, écriture */
	readonly run: (file: File, kind: ImportKind, dryRun: boolean) => Promise<void>;
	readonly reset: () => void;
}

/** Envoi d'un fichier Excel à `/api/imports` (multipart) : aperçu sans écriture, puis import confirmé. */
export const useFileImport = (): FileImport => {
	const translate = useTranslate();
	const {open} = useNotification();
	const queryClient = useQueryClient();
	const [preview, setPreview] = useState<ImportResultDto | null>(null);
	const [isRunning, setRunning] = useState(false);

	const run = async (file: File, kind: ImportKind, dryRun: boolean): Promise<void> => {
		const body = new FormData();
		body.append('file', file);
		body.append('kind', kind);
		body.append('dryRun', String(dryRun));
		setRunning(true);
		try {
			const response = await fetch(`${API_URL}/imports`, {method: 'POST', body});
			const result = (await response.json()) as ImportResultDto & {message?: string};
			if (!response.ok) {
				open?.({type: 'error', message: translate('imports.failed'), description: result.message});
				return;
			}
			setPreview(result);
			if (!dryRun) {
				open?.({type: 'success', message: translate('imports.done', {created: result.created, updated: result.updated})});
				await queryClient.invalidateQueries();
			}
		} finally {
			setRunning(false);
		}
	};

	return {preview, isRunning, run, reset: () => setPreview(null)};
};
