import {CheckCircleOutlined, ClockCircleOutlined, CloseCircleOutlined, ExclamationCircleOutlined, InboxOutlined, LoadingOutlined, SafetyCertificateOutlined} from '@ant-design/icons';
import type {DocumentControlStatus, DocumentStatus} from '@core/interfaces/finance';
import {useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import {Tag} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

const STATUS_VISUALS: Record<DocumentStatus, {color?: string; icon: ReactNode}> = {
	recu: {icon: <ClockCircleOutlined />},
	en_lecture: {icon: <LoadingOutlined />},
	a_integrer: {color: STATUS_COLORS.good, icon: <SafetyCertificateOutlined />},
	a_verifier: {color: STATUS_COLORS.warning, icon: <ExclamationCircleOutlined />},
	integre: {color: STATUS_COLORS.good, icon: <CheckCircleOutlined />},
	archive: {icon: <InboxOutlined />},
	erreur: {color: STATUS_COLORS.critical, icon: <CloseCircleOutlined />},
};

const CONTROL_VISUALS: Record<DocumentControlStatus, {color?: string; icon: ReactNode}> = {
	verifie: {color: STATUS_COLORS.good, icon: <SafetyCertificateOutlined />},
	ecart: {color: STATUS_COLORS.critical, icon: <ExclamationCircleOutlined />},
	non_controlable: {icon: <ClockCircleOutlined />},
};

/** Étape du document (reçu, en lecture, à intégrer…) : couleur, icône et libellé. */
export const DocumentStatusTag: FunctionComponent<{status: DocumentStatus}> = ({status}) => {
	const translate = useTranslate();
	const visual = STATUS_VISUALS[status];
	return (
		<Tag color={visual.color} icon={visual.icon}>
			{translate(`documents.statuses.${status}`)}
		</Tag>
	);
};

/** Résultat du contrôle du document par ses propres totaux. */
export const DocumentControlTag: FunctionComponent<{status: DocumentControlStatus | null}> = ({status}) => {
	const translate = useTranslate();
	if (!status) {
		return null;
	}
	const visual = CONTROL_VISUALS[status];
	return (
		<Tag color={visual.color} icon={visual.icon}>
			{translate(`documents.controls.${status}`)}
		</Tag>
	);
};
