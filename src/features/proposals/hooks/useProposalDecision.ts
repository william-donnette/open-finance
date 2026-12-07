import {API_URL} from '@config';
import type {ProposalDto} from '@core/interfaces/api';
import {useNotification, useTranslate} from '@refinedev/core';
import {useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';

/** Accepte ou refuse une proposition MCP, puis rafraîchit les données (objectif créé, profil modifié). */
export const useProposalDecision = (onDone?: () => void) => {
	const translate = useTranslate();
	const {open} = useNotification();
	const queryClient = useQueryClient();
	const [decidingId, setDecidingId] = useState<number | null>(null);

	const decide = async (proposal: ProposalDto, accept: boolean): Promise<void> => {
		setDecidingId(proposal.id);
		try {
			const response = await fetch(`${API_URL}/proposals/${proposal.id}`, {
				method: 'POST',
				headers: {'Content-Type': 'application/json'},
				body: JSON.stringify({accept}),
			});
			if (!response.ok) {
				const body = (await response.json().catch(() => ({}))) as {message?: string};
				open?.({type: 'error', message: translate('proposals.failed'), description: body.message ?? response.statusText});
				return;
			}
			open?.({type: 'success', message: translate(accept ? 'proposals.accepted' : 'proposals.refused')});
			void queryClient.invalidateQueries();
			onDone?.();
		} finally {
			setDecidingId(null);
		}
	};

	return {decide, decidingId};
};
