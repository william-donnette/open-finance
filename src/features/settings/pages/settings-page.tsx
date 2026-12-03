'use client';

import {DownloadOutlined, SaveOutlined} from '@ant-design/icons';
import {API_URL} from '@config';
import {useAction} from '@core/hooks/useAction';
import {useMetric} from '@core/hooks/useMetric';
import type {ProfileDto} from '@core/interfaces/api';
import AssetClassesTable from '@features/settings/components/asset-classes-table';
import CategoriesTable from '@features/settings/components/categories-table';
import ProfileForm from '@features/settings/components/profile-form';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {Button, Card, Space, Typography} from 'antd';
import type {FunctionComponent} from 'react';

/** Paramètres : profil et hypothèses, classes d'actifs, sauvegarde chiffrée à la demande. */
const SettingsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const profile = useMetric<ProfileDto>('profile');
	const backup = useAction<{file: string}>('actions/backup', 'settings.backupDone');

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Typography.Title level={3} className="!m-0">
				{translate('settings.title')}
			</Typography.Title>
			<Card size="small" title={translate('settings.profile')}>
				<PageState isLoading={profile.isLoading} isError={profile.isError} errorTitle={translate('errors.loading')}>
					{profile.data && <ProfileForm profile={profile.data} />}
				</PageState>
			</Card>
			<Card size="small" title={translate('settings.assetClasses')}>
				<AssetClassesTable />
			</Card>
			<Card size="small" title={translate('categories.title')}>
				<CategoriesTable />
			</Card>
			<Card size="small" title={translate('settings.backup')}>
				<Space orientation="vertical">
					<Typography.Text>{translate('settings.backupText')}</Typography.Text>
					<Space wrap>
						<Button icon={<SaveOutlined />} loading={backup.isRunning} onClick={() => void backup.run()}>
							{translate('settings.backupNow')}
						</Button>
						<Button icon={<DownloadOutlined />} href={`${API_URL}/export/csv`}>
							{translate('imports.csvExportButton')}
						</Button>
					</Space>
				</Space>
			</Card>
		</Space>
	);
};

export default SettingsPage;
