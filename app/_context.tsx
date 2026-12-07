'use client';

import {AntdRegistry} from '@ant-design/nextjs-registry';
import {APP_NAME} from '@config';
import {dataProviderBuilder} from '@core/providers/data-provider';
import {DisplayCurrencyProvider} from '@core/providers/display-currency';
import {i18nProviderBuilder} from '@core/providers/i18n-provider';
import {useAntd6NotificationProvider} from '@core/providers/notification-provider';
import {resourcesProviderBuilder} from '@core/providers/resources-provider';
import AppHeader from '@features/app-shell/components/app-header';
import AppSider from '@features/app-shell/components/app-sider';
import AuthGate from '@features/auth/components/auth-gate';
import '@i18n';
import {ThemedLayout, ThemedTitle} from '@refinedev/antd';
import '@refinedev/antd/dist/reset.css';
import {Refine} from '@refinedev/core';
import routerProvider from '@refinedev/nextjs-router';
import {ANTD_THEME} from '@theme';
import {App as AntdApp, ConfigProvider} from 'antd';
import enUS from 'antd/locale/en_US';
import frFR from 'antd/locale/fr_FR';
import {FundOutlined} from '@ant-design/icons';
import type {FunctionComponent, PropsWithChildren} from 'react';
import {useMemo} from 'react';
import {useTranslation} from 'react-i18next';

/** 1 minute sans nouvelle requête : les indicateurs changent au plus une fois par synchro */
const QUERY_STALE_TIME = 60_000;

const RefineApp: FunctionComponent<PropsWithChildren> = ({children}) => {
	const {t, i18n} = useTranslation();
	const i18nProvider = useMemo(() => i18nProviderBuilder(t, i18n), [t, i18n]);
	const dataProvider = useMemo(() => dataProviderBuilder(), []);
	const resources = useMemo(() => resourcesProviderBuilder(t), [t]);
	return (
		<Refine
			routerProvider={routerProvider}
			dataProvider={dataProvider}
			i18nProvider={i18nProvider}
			notificationProvider={useAntd6NotificationProvider}
			resources={resources}
			options={{
				syncWithLocation: true,
				warnWhenUnsavedChanges: true,
				disableTelemetry: true,
				title: {text: APP_NAME, icon: <FundOutlined />},
				reactQuery: {clientConfig: {defaultOptions: {queries: {staleTime: QUERY_STALE_TIME}}}},
			}}
		>
			<DisplayCurrencyProvider>
				<ThemedLayout
					Header={AppHeader}
					Sider={AppSider}
					Title={(props) => <ThemedTitle {...props} icon={<FundOutlined />} text={APP_NAME} />}
				>
					{children}
				</ThemedLayout>
			</DisplayCurrencyProvider>
		</Refine>
	);
};

const ClientContext: FunctionComponent<PropsWithChildren> = ({children}) => {
	const {i18n} = useTranslation();
	return (
		<AntdRegistry>
			<ConfigProvider theme={ANTD_THEME} locale={i18n.language === 'en' ? enUS : frFR}>
				<AntdApp>
					<AuthGate>
						<RefineApp>{children}</RefineApp>
					</AuthGate>
				</AntdApp>
			</ConfigProvider>
		</AntdRegistry>
	);
};

export default ClientContext;
