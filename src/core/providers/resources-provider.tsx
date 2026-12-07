import {
	AimOutlined,
	BankOutlined,
	CreditCardOutlined,
	DashboardOutlined,
	FileTextOutlined,
	FolderOpenOutlined,
	FundOutlined,
	PieChartOutlined,
	RiseOutlined,
	SafetyCertificateOutlined,
	SettingOutlined,
	SwapOutlined,
	StockOutlined,
} from '@ant-design/icons';
import type {ResourceProps} from '@refinedev/core';
import type {TFunction} from 'i18next';

/**
 * Ressources Refine et entrées du menu. `name` = segment de l'API (`/api/<name>`) pour les ressources CRUD ;
 * les pages d'indicateurs sans CRUD portent un nom propre et seulement `list`. Libellés traduits (reconstruits au changement de langue).
 */
export const resourcesProviderBuilder = (t: TFunction): Array<ResourceProps> => [
	// Synthèse et suivi quotidien
	{name: 'dashboard', list: '/', meta: {label: t('menu.dashboard'), icon: <DashboardOutlined />}},
	{name: 'budget', list: '/budget', meta: {label: t('menu.budget'), icon: <PieChartOutlined />}},
	{name: 'transactions', list: '/transactions', create: '/transactions/create', meta: {label: t('menu.transactions'), icon: <SwapOutlined />}},
	// Comptes, patrimoine et investissements
	{name: 'accounts', list: '/accounts', show: '/accounts/:id', meta: {label: t('menu.accounts'), icon: <BankOutlined />}},
	{name: 'patrimony', list: '/patrimony', show: '/patrimony/:id', meta: {label: t('menu.patrimony'), icon: <FundOutlined />}},
	{name: 'positions', list: '/positions', meta: {label: t('menu.positions'), icon: <StockOutlined />}},
	{name: 'interests', list: '/interests', meta: {label: t('menu.interests'), icon: <RiseOutlined />}},
	{name: 'debts', list: '/debts', show: '/debts/:id', meta: {label: t('menu.debts'), icon: <CreditCardOutlined />}},
	// Stratégie et bilans
	{name: 'goals', list: '/goals', meta: {label: t('menu.goals'), icon: <AimOutlined />, canDelete: true}},
	{name: 'reports', list: '/reports', show: '/reports/:id', meta: {label: t('menu.reports'), icon: <FileTextOutlined />}},
	// Documents et administration
	{name: 'documents', list: '/documents', meta: {label: t('menu.documents'), icon: <FolderOpenOutlined />, canDelete: true}},
	{name: 'data-health', list: '/data-health', meta: {label: t('menu.dataHealth'), icon: <SafetyCertificateOutlined />}},
	{name: 'settings', list: '/settings', meta: {label: t('menu.settings'), icon: <SettingOutlined />}},
	{name: 'budget-plans', meta: {hide: true}},
	{name: 'budget-templates', meta: {hide: true}},
	{name: 'categories', meta: {hide: true}},
	{name: 'asset-classes', meta: {hide: true}},
	{name: 'alerts', meta: {hide: true}},
	{name: 'loans', meta: {hide: true}},
];
