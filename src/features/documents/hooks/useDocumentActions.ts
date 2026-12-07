import {API_URL} from '@config';
import type {DocumentIntegrationDto} from '@core/interfaces/api';
import {useNotification, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';

/** Choix de l'aperçu « Vérifier » transmis à l'intégration. */
export interface ReviewChoices {
	readonly accountId?: number | null;
	readonly newAccount?: {name: string; assetClass: string; envelope: string} | null;
	readonly excludedLines?: ReadonlyArray<number>;
	readonly categoryByLine?: Readonly<Record<number, number | null>>;
	readonly learn?: boolean;
}

export interface DocumentActions {
	readonly busyId: number | 'upload' | null;
	readonly upload: (files: ReadonlyArray<File>) => Promise<void>;
	readonly integrate: (id: number, choices?: ReviewChoices) => Promise<DocumentIntegrationDto | undefined>;
	readonly reread: (id: number) => Promise<void>;
}

/** Actions de « Mes documents » : dépôt (lecture en arrière-plan), intégration « Continuer » / « Vérifier », relecture. */
export const useDocumentActions = (): DocumentActions => {
	const translate = useTranslate();
	const {open} = useNotification();
	const queryClient = useQueryClient();
	const [busyId, setBusyId] = useState<number | 'upload' | null>(null);

	const call = async <T,>(busy: number | 'upload', url: string, init: RequestInit): Promise<T | undefined> => {
		setBusyId(busy);
		try {
			const response = await fetch(`${API_URL}/${url}`, init);
			const body = (await response.json()) as T & {message?: string};
			if (!response.ok) {
				open?.({type: 'error', message: translate('documents.failed'), description: body.message});
				return undefined;
			}
			await queryClient.invalidateQueries();
			return body;
		} finally {
			setBusyId(null);
		}
	};

	return {
		busyId,
		upload: async (files) => {
			const body = new FormData();
			files.forEach((file) => body.append('files', file));
			const result = await call<{documents: Array<{duplicate: boolean}>}>('upload', 'documents', {method: 'POST', body});
			if (result) {
				const duplicates = result.documents.filter((document) => document.duplicate).length;
				open?.({
					type: 'success',
					message: translate('documents.uploaded', {count: result.documents.length - duplicates}),
					description: duplicates ? translate('documents.duplicates', {count: duplicates}) : undefined,
				});
			}
		},
		integrate: async (id, choices = {}) => {
			const result = await call<DocumentIntegrationDto>(id, `documents/${id}/integrate`, {
				method: 'POST',
				headers: {'Content-Type': 'application/json'},
				body: JSON.stringify(choices),
			});
			if (result) {
				open?.({
					type: 'success',
					message: translate('documents.integrated', {count: result.created}),
					description: translate('documents.integratedDetail', {duplicates: result.duplicates, uncategorized: result.uncategorized}),
				});
			}
			return result;
		},
		reread: async (id) => {
			await call(id, `documents/${id}/read`, {method: 'POST'});
		},
	};
};
