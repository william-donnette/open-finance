import {
	AimOutlined,
	BankOutlined,
	CloudUploadOutlined,
	DashboardOutlined,
	FileTextOutlined,
	FundOutlined,
	PieChartOutlined,
	RobotOutlined,
	SafetyCertificateOutlined,
	SettingOutlined,
	SwapOutlined,
} from '@ant-design/icons';
import type {ResourceProps} from '@refinedev/core';
import type {TFunction} from 'i18next';

/**
 * Ressources Refine et entrées du menu. `name` = segment de l'API (`/api/<name>`) pour les ressources CRUD ;
 * les pages d'indicateurs sans CRUD portent un nom propre et seulement `list`. Libellés traduits (reconstruits au changement de langue).
 */
export const resourcesProviderBuilder = (t: TFunction): Array<ResourceProps> => [
	{name: 'dashboard', list: '/', meta: {label: t('menu.dashboard'), icon: <DashboardOutlined />}},
	{name: 'budget', list: '/budget', meta: {label: t('menu.budget'), icon: <PieChartOutlined />}},
	{name: 'accounts', list: '/accounts', meta: {label: t('menu.accounts'), icon: <BankOutlined />}},
	{name: 'transactions', list: '/transactions', create: '/transactions/create', meta: {label: t('menu.transactions'), icon: <SwapOutlined />}},
	{name: 'patrimony', list: '/patrimony', meta: {label: t('menu.patrimony'), icon: <FundOutlined />}},
	{
		name: 'goals',
		list: '/goals',
		create: '/goals/create',
		edit: '/goals/:id/edit',
		meta: {label: t('menu.goals'), icon: <AimOutlined />, canDelete: true},
	},
	{name: 'advisor', list: '/advisor', meta: {label: t('menu.advisor'), icon: <RobotOutlined />}},
	{name: 'reports', list: '/reports', show: '/reports/:id', meta: {label: t('menu.reports'), icon: <FileTextOutlined />}},
	{name: 'data-health', list: '/data-health', meta: {label: t('menu.dataHealth'), icon: <SafetyCertificateOutlined />}},
	{name: 'imports', list: '/imports', meta: {label: t('menu.imports'), icon: <CloudUploadOutlined />}},
	{name: 'settings', list: '/settings', meta: {label: t('menu.settings'), icon: <SettingOutlined />}},
	{name: 'budget-plans', meta: {hide: true}},
	{name: 'budget-templates', meta: {hide: true}},
	{name: 'categories', meta: {hide: true}},
	{name: 'asset-classes', meta: {hide: true}},
	{name: 'alerts', meta: {hide: true}},
];
