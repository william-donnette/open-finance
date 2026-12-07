'use client';

import {SyncOutlined} from '@ant-design/icons';
import type {DataHealthDto} from '@core/interfaces/api';
import {useAction} from '@core/hooks/useAction';
import {useMetric} from '@core/hooks/useMetric';
import {SUPPORTED_LANGUAGES} from '@config';
import AccountMenu from '@features/auth/components/account-menu';
import {useGetLocale, useSetLocale, useTranslate} from '@refinedev/core';
import HealthBadge from '@ui/health-badge';
import {Button, Layout, Select, Space, Tooltip} from 'antd';
import Link from 'next/link';
import type {FunctionComponent} from 'react';

/** En-tête : pastille de santé des données, actualisation manuelle, langue, compte connecté (mode multi-comptes). */
const AppHeader: FunctionComponent = () => {
	const translate = useTranslate();
	const locale = useGetLocale();
	const changeLanguage = useSetLocale();
	const health = useMetric<DataHealthDto>('data-health');
	const sync = useAction('actions/sync', 'notifications.syncDone');

	return (
		<Layout.Header className="flex items-center justify-end" style={{background: 'transparent', paddingInline: 16, height: 56}}>
			<Space size="middle">
				{health.data && (
					<Link href="/data-health">
						<HealthBadge level={health.data.level} label={translate(`health.levels.${health.data.level}`)} />
					</Link>
				)}
				<Tooltip title={translate('actions.syncHint')}>
					<Button icon={<SyncOutlined spin={sync.isRunning} />} loading={sync.isRunning} onClick={() => void sync.run().then(health.refetch)}>
						{translate('actions.sync')}
					</Button>
				</Tooltip>
				<Select
					size="small"
					value={locale()}
					onChange={(language: string) => void changeLanguage(language)}
					options={SUPPORTED_LANGUAGES.map((language) => ({value: language, label: language.toUpperCase()}))}
					aria-label={translate('actions.language')}
				/>
				<AccountMenu />
			</Space>
		</Layout.Header>
	);
};

export default AppHeader;
