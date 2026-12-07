'use client';

import {SyncOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {DISPLAY_CURRENCIES, type DisplayCurrency} from '@core/interfaces/finance';
import {useDisplayCurrency} from '@core/providers/display-currency';
import {useSaveMarketSettings} from '@features/settings/hooks/useSaveMarketSettings';
import {useTranslate} from '@refinedev/core';
import {Alert, Button, Select, Space, Switch, Typography} from 'antd';
import type {FunctionComponent} from 'react';

/**
 * Cours et devises : devise d'affichage et suivi des cours en ligne (désactivé par défaut).
 * Le texte rappelle exactement ce qui sort de la machine une fois le suivi activé.
 */
const MarketSettingsCard: FunctionComponent = () => {
	const translate = useTranslate();
	const {date} = useCurrency();
	const {settings, reload} = useDisplayCurrency();
	const {save, saving} = useSaveMarketSettings();
	const refresh = useAction<{priced: number}>('actions/market', 'market.refreshed');

	if (!settings) {
		return null;
	}
	const missingRate = settings.displayCurrency !== 'EUR' && settings.displayRate === null;
	return (
		<Space orientation="vertical" className="w-full">
			<Space wrap>
				<Typography.Text>{translate('market.displayCurrency')}</Typography.Text>
				<Select<DisplayCurrency>
					value={settings.displayCurrency}
					loading={saving}
					onChange={(displayCurrency) => void save({displayCurrency})}
					options={DISPLAY_CURRENCIES.map((code) => ({value: code, label: code}))}
					className="min-w-28"
				/>
			</Space>
			{missingRate && <Alert type="warning" showIcon title={translate('market.missingRate')} />}
			<Space wrap>
				<Switch
					checked={settings.marketDataEnabled}
					loading={saving}
					onChange={(marketDataEnabled) => void save({marketDataEnabled})}
				/>
				<Typography.Text>{translate('market.enable')}</Typography.Text>
			</Space>
			<Typography.Text type="secondary" className="text-xs">
				{translate('market.privacy')}
			</Typography.Text>
			{settings.marketDataEnabled && (
				<Space wrap>
					<Button
						icon={<SyncOutlined />}
						loading={refresh.isRunning}
						onClick={() => void refresh.run().then(reload)}
					>
						{translate('market.refresh')}
					</Button>
					<Typography.Text type="secondary">
						{translate('market.lastRefresh', {date: settings.marketDataAt ? date(settings.marketDataAt.slice(0, 10)) : '—'})}
					</Typography.Text>
				</Space>
			)}
		</Space>
	);
};

export default MarketSettingsCard;
