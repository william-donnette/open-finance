'use client';

import {SaveOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useMetric} from '@core/hooks/useMetric';
import type {ProfileDto, ProposalDto} from '@core/interfaces/api';
import SecurityCard from '@features/auth/components/security-card';
import ProposalCard from '@features/proposals/components/proposal-card';
import {useProposalDecision} from '@features/proposals/hooks/useProposalDecision';
import AssetClassesTable from '@features/settings/components/asset-classes-table';
import CategoriesTable from '@features/settings/components/categories-table';
import CsvBackupCard from '@features/settings/components/csv-backup-card';
import MarketSettingsCard from '@features/settings/components/market-settings-card';
import McpAccessCard from '@features/settings/components/mcp-access-card';
import ProfileForm from '@features/settings/components/profile-form';
import {useTranslate} from '@refinedev/core';
import PageState from '@ui/page-state';
import {Button, Card, Space, Tabs, Typography} from 'antd';
import {useRouter, useSearchParams} from 'next/navigation';
import {Suspense, type FunctionComponent} from 'react';

type SettingsTab = 'general' | 'profile' | 'mcp' | 'asset-classes' | 'categories' | 'backup';

const parseTab = (raw: string | null): SettingsTab => {
	switch (raw) {
		case 'profile':
		case 'mcp':
		case 'asset-classes':
		case 'categories':
		case 'backup':
			return raw;
		default:
			return 'general';
	}
};

/** Contenu des paramètres et informations de profil, organisé par section via `?tab=`. */
const SettingsContent: FunctionComponent = () => {
	const translate = useTranslate();
	const router = useRouter();
	const searchParams = useSearchParams();
	const activeTab = parseTab(searchParams.get('tab'));
	const isProfileView = activeTab === 'profile';

	const profile = useMetric<ProfileDto>('profile');
	const proposals = useMetric<Array<ProposalDto>>('proposals');
	const pendingProfileProposals = (proposals.data ?? []).filter(
		(proposal) => proposal.kind === 'profil' && proposal.status === 'en_attente'
	);
	const {decide, decidingId} = useProposalDecision(() => {
		proposals.refetch();
		profile.refetch();
	});
	const backup = useAction<{file: string}>('actions/backup', 'settings.backupDone');

	const profileSection = (
		<Space orientation="vertical" size="middle" className="w-full">
			{pendingProfileProposals.length > 0 && (
				<Card size="small" title={translate('proposals.pendingProfile')}>
					<Space orientation="vertical" className="w-full">
						{pendingProfileProposals.map((proposal) => (
							<ProposalCard
								key={proposal.id}
								proposal={proposal}
								isDeciding={decidingId === proposal.id}
								onDecide={(accept) => void decide(proposal, accept)}
							/>
						))}
					</Space>
				</Card>
			)}
			<Card id="profil" size="small" title={translate('settings.profile')}>
				<PageState isLoading={profile.isLoading} isError={profile.isError} errorTitle={translate('errors.loading')}>
					{profile.data && <ProfileForm profile={profile.data} />}
				</PageState>
			</Card>
		</Space>
	);

	if (isProfileView) {
		return (
			<Space orientation="vertical" size="middle" className="w-full">
				<Typography.Title level={3} className="!m-0">
					{translate('menu.profileInfo')}
				</Typography.Title>
				{profileSection}
			</Space>
		);
	}

	const settingsTabs: Array<{key: SettingsTab; label: string; children: ReturnType<typeof profileSection['type']>}> = [
		{
			key: 'general',
			label: translate('menu.settingsGeneral'),
			children: (
				<Space orientation="vertical" size="middle" className="w-full">
					<SecurityCard />
					<Card id="cours" size="small" title={translate('market.title')}>
						<MarketSettingsCard />
					</Card>
				</Space>
			),
		},
		{
			key: 'mcp',
			label: translate('menu.settingsMcp'),
			children: (
				<Card size="small" title={translate('mcp.title')}>
					<McpAccessCard />
				</Card>
			),
		},
		{
			key: 'asset-classes',
			label: translate('menu.settingsAssetClasses'),
			children: (
				<Card size="small" title={translate('settings.assetClasses')}>
					<AssetClassesTable />
				</Card>
			),
		},
		{
			key: 'categories',
			label: translate('menu.settingsCategories'),
			children: (
				<Card size="small" title={translate('categories.title')}>
					<CategoriesTable />
				</Card>
			),
		},
		{
			key: 'backup',
			label: translate('menu.settingsBackup'),
			children: (
				<Space orientation="vertical" size="middle" className="w-full">
					<Card size="small" title={translate('settings.backup')}>
						<Space orientation="vertical">
							<Typography.Text>{translate('settings.backupText')}</Typography.Text>
							<Button icon={<SaveOutlined />} loading={backup.isRunning} onClick={() => void backup.run()}>
								{translate('settings.backupNow')}
							</Button>
						</Space>
					</Card>
					<CsvBackupCard />
				</Space>
			),
		},
	];

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Typography.Title level={3} className="!m-0">
				{translate('settings.title')}
			</Typography.Title>
			<Tabs
				activeKey={activeTab}
				onChange={(key) => router.replace(key === 'general' ? '/settings' : `/settings?tab=${key}`)}
				items={settingsTabs}
			/>
		</Space>
	);
};

/** Enveloppe Suspense requise par Next.js App Router autour de `useSearchParams`. */
const SettingsPage: FunctionComponent = () => (
	<Suspense fallback={null}>
		<SettingsContent />
	</Suspense>
);

export default SettingsPage;
