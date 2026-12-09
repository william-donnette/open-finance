'use client';

import {
	AimOutlined,
	AppstoreOutlined,
	BankOutlined,
	CalculatorOutlined,
	CloudDownloadOutlined,
	CreditCardOutlined,
	DashboardOutlined,
	FileTextOutlined,
	FolderOpenOutlined,
	FundOutlined,
	HomeOutlined,
	IdcardOutlined,
	KeyOutlined,
	LeftOutlined,
	PieChartOutlined,
	RightOutlined,
	RiseOutlined,
	SafetyCertificateOutlined,
	SettingOutlined,
	StockOutlined,
	SwapOutlined,
	TagsOutlined,
	UserOutlined,
	WarningOutlined,
} from '@ant-design/icons';
import {APP_NAME} from '@config';
import {ThemedTitle, useThemedLayoutContext, type RefineThemedLayoutSiderProps} from '@refinedev/antd';
import {useTranslate} from '@refinedev/core';
import {Button, Drawer, Grid, Layout, Menu, theme, type MenuProps} from 'antd';
import Link from 'next/link';
import {usePathname, useSearchParams} from 'next/navigation';
import {Suspense, useState, type FunctionComponent} from 'react';

const PARENT_BY_KEY: Readonly<Record<string, string>> = {
	budget: 'accounting',
	transactions: 'accounting',
	reports: 'accounting',
	patrimony: 'investment',
	positions: 'investment',
	interests: 'investment',
	'profile-info': 'profile',
	documents: 'profile',
	'data-health': 'profile',
	'suspicious-transactions': 'profile',
	'settings-general': 'settings',
	'settings-mcp': 'settings',
	'settings-asset-classes': 'settings',
	'settings-categories': 'settings',
	'settings-backup': 'settings',
};

const selectedKeyFromRoute = (pathname: string, tab: string | null): string => {
	if (pathname === '/') {
		return 'dashboard';
	}
	if (pathname.startsWith('/accounts')) {
		return 'accounts';
	}
	if (pathname.startsWith('/assets')) {
		return 'assets';
	}
	if (pathname.startsWith('/debts')) {
		return 'debts';
	}
	if (pathname.startsWith('/budget')) {
		return 'budget';
	}
	if (pathname.startsWith('/transactions')) {
		return 'transactions';
	}
	if (pathname.startsWith('/reports')) {
		return 'reports';
	}
	if (pathname.startsWith('/patrimony')) {
		return 'patrimony';
	}
	if (pathname.startsWith('/positions')) {
		return 'positions';
	}
	if (pathname.startsWith('/interests')) {
		return 'interests';
	}
	if (pathname.startsWith('/goals')) {
		return 'goals';
	}
	if (pathname.startsWith('/documents')) {
		return 'documents';
	}
	if (pathname.startsWith('/data-health')) {
		return 'data-health';
	}
	if (pathname.startsWith('/suspicious-transactions')) {
		return 'suspicious-transactions';
	}
	if (pathname.startsWith('/settings')) {
		switch (tab) {
			case 'profile':
				return 'profile-info';
			case 'mcp':
				return 'settings-mcp';
			case 'asset-classes':
				return 'settings-asset-classes';
			case 'categories':
				return 'settings-categories';
			case 'backup':
				return 'settings-backup';
			default:
				return 'settings-general';
		}
	}
	return 'dashboard';
};

/** Corps interne du menu latéral lisant l'URL courante (inclus les paramètres de requête). */
const SiderMenu: FunctionComponent<{readonly collapsed: boolean; readonly onNavigate?: () => void}> = ({
	collapsed,
	onNavigate,
}) => {
	const translate = useTranslate();
	const pathname = usePathname() ?? '/';
	const searchParams = useSearchParams();
	const selectedKey = selectedKeyFromRoute(pathname, searchParams.get('tab'));
	const activeParent = PARENT_BY_KEY[selectedKey];
	const [openKeys, setOpenKeys] = useState<Array<string>>(() =>
		activeParent ? [activeParent] : []
	);

	const link = (href: string, label: string) => (
		<Link href={href} onClick={onNavigate}>
			{label}
		</Link>
	);

	const items: MenuProps['items'] = [
		{
			key: 'dashboard',
			icon: <DashboardOutlined />,
			label: link('/', translate('menu.dashboard')),
		},
		{key: 'accounts', icon: <BankOutlined />, label: link('/accounts', translate('menu.accounts'))},
		{key: 'assets', icon: <HomeOutlined />, label: link('/assets', translate('menu.assets'))},
		{key: 'debts', icon: <CreditCardOutlined />, label: link('/debts', translate('menu.debts'))},
		{
			key: 'accounting',
			icon: <CalculatorOutlined />,
			label: translate('menu.groups.accounting'),
			children: [
				{key: 'budget', icon: <PieChartOutlined />, label: link('/budget', translate('menu.budget'))},
				{key: 'transactions', icon: <SwapOutlined />, label: link('/transactions', translate('menu.transactions'))},
				{key: 'reports', icon: <FileTextOutlined />, label: link('/reports', translate('menu.reports'))},
			],
		},
		{
			key: 'investment',
			icon: <FundOutlined />,
			label: translate('menu.groups.investment'),
			children: [
				{key: 'patrimony', icon: <FundOutlined />, label: link('/patrimony', translate('menu.patrimony'))},
				{key: 'positions', icon: <StockOutlined />, label: link('/positions', translate('menu.positions'))},
				{key: 'interests', icon: <RiseOutlined />, label: link('/interests', translate('menu.interests'))},
			],
		},
		{key: 'goals', icon: <AimOutlined />, label: link('/goals', translate('menu.goals'))},
		{
			key: 'profile',
			icon: <UserOutlined />,
			label: translate('menu.groups.profile'),
			children: [
				{
					key: 'profile-info',
					icon: <IdcardOutlined />,
					label: link('/settings?tab=profile', translate('menu.profileInfo')),
				},
				{key: 'documents', icon: <FolderOpenOutlined />, label: link('/documents', translate('menu.documents'))},
				{
					key: 'data-health',
					icon: <SafetyCertificateOutlined />,
					label: link('/data-health', translate('menu.dataHealth')),
				},
				{
					key: 'suspicious-transactions',
					icon: <WarningOutlined />,
					label: link('/suspicious-transactions', translate('menu.suspiciousTransactions')),
				},
			],
		},
		{
			key: 'settings',
			icon: <SettingOutlined />,
			label: translate('menu.groups.settings'),
			children: [
				{
					key: 'settings-general',
					icon: <SettingOutlined />,
					label: link('/settings', translate('menu.settingsGeneral')),
				},
				{
					key: 'settings-mcp',
					icon: <KeyOutlined />,
					label: link('/settings?tab=mcp', translate('menu.settingsMcp')),
				},
				{
					key: 'settings-asset-classes',
					icon: <AppstoreOutlined />,
					label: link('/settings?tab=asset-classes', translate('menu.settingsAssetClasses')),
				},
				{
					key: 'settings-categories',
					icon: <TagsOutlined />,
					label: link('/settings?tab=categories', translate('menu.settingsCategories')),
				},
				{
					key: 'settings-backup',
					icon: <CloudDownloadOutlined />,
					label: link('/settings?tab=backup', translate('menu.settingsBackup')),
				},
			],
		},
	];

	const effectiveOpenKeys = Array.from(
		new Set([...openKeys, ...(activeParent ? [activeParent] : [])])
	);

	return (
		<Menu
			mode="inline"
			selectedKeys={[selectedKey]}
			items={items}
			style={{borderInlineEnd: 'none', flex: 1, overflowY: 'auto'}}
			{...(collapsed
				? {}
				: {
						openKeys: effectiveOpenKeys,
						onOpenChange: setOpenKeys,
					})}
		/>
	);
};
SiderMenu.displayName = 'SiderMenu';

/** Barre latérale structurée : accès direct (Tableau de bord, Comptes, Biens, Crédits, Mes projets) et menus « Comptabilité », « Investissement », « Mes données », « Paramètres ». */
const AppSider: FunctionComponent<RefineThemedLayoutSiderProps> = ({Title: TitleFromProps}) => {
	const {token} = theme.useToken();
	const {siderCollapsed, setSiderCollapsed, mobileSiderOpen, setMobileSiderOpen} = useThemedLayoutContext();
	const breakpoint = Grid.useBreakpoint();
	const isMobile = typeof breakpoint.lg === 'undefined' ? false : !breakpoint.lg;
	const RenderTitle = TitleFromProps ?? ThemedTitle;

	const header = (collapsed: boolean) => (
		<div
			className="flex items-center px-4 shrink-0"
			style={{
				height: 64,
				justifyContent: collapsed ? 'center' : 'flex-start',
				backgroundColor: token.colorBgElevated,
			}}
		>
			<RenderTitle collapsed={collapsed} text={APP_NAME} icon={<FundOutlined />} />
		</div>
	);

	if (isMobile) {
		return (
			<Drawer
				open={mobileSiderOpen}
				onClose={() => setMobileSiderOpen(false)}
				placement="left"
				size={240}
				closable={false}
				styles={{body: {padding: 0, display: 'flex', flexDirection: 'column'}}}
			>
				{header(false)}
				<Suspense fallback={null}>
					<SiderMenu collapsed={false} onNavigate={() => setMobileSiderOpen(false)} />
				</Suspense>
			</Drawer>
		);
	}

	return (
		<Layout.Sider
			collapsible
			collapsed={siderCollapsed}
			onCollapse={(collapsed) => setSiderCollapsed(collapsed)}
			width={236}
			collapsedWidth={80}
			trigger={
				<Button
					type="text"
					block
					icon={siderCollapsed ? <RightOutlined /> : <LeftOutlined />}
					style={{borderRadius: 0, height: '100%', color: token.colorPrimary}}
				/>
			}
			style={{
				backgroundColor: token.colorBgContainer,
				borderRight: `1px solid ${token.colorBorderSecondary}`,
				display: 'flex',
				flexDirection: 'column',
			}}
		>
			<div className="flex flex-col h-full">
				{header(siderCollapsed)}
				<Suspense fallback={null}>
					<SiderMenu collapsed={siderCollapsed} />
				</Suspense>
			</div>
		</Layout.Sider>
	);
};

export default AppSider;
