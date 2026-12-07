import {BulbOutlined} from '@ant-design/icons';
import {useCurrency} from '@core/hooks/useCurrency';
import {normalizeZero} from '@core/metrics/money';
import type {Recommendation} from '@core/metrics/recommendations';
import {useTranslate} from '@refinedev/core';
import {Empty, List, Typography} from 'antd';
import type {FunctionComponent} from 'react';

interface RecommendationListProps {
	recommendations: ReadonlyArray<Recommendation>;
}

/** Actions chiffrées par le code, rédigées par i18n (l'assistant les détaille sur demande). */
const RecommendationList: FunctionComponent<RecommendationListProps> = ({recommendations}) => {
	const translate = useTranslate();
	const {moneyShort, percent, month} = useCurrency();

	const textOf = (recommendation: Recommendation): string => {
		switch (recommendation.kind) {
			case 'placer_argent_qui_dort':
				return translate('recommendations.placer_argent_qui_dort', {
					amount: moneyShort(recommendation.amountCents),
					gain: moneyShort(recommendation.annualGainCents),
					rate: percent(recommendation.rate),
				});
			case 'constituer_epargne_precaution':
				return translate('recommendations.constituer_epargne_precaution', {
					amount: moneyShort(recommendation.missingCents),
					current: normalizeZero(recommendation.currentMonths, 1).toFixed(1),
					target: recommendation.targetMonths,
				});
			case 'financer_objectif':
				return translate('recommendations.financer_objectif', {
					goal: recommendation.goalName,
					amount: moneyShort(recommendation.monthlyCents),
					vehicle: translate(`goals.vehicles.${recommendation.vehicle}`),
					date: month(recommendation.targetDate),
				});
			case 'rembourser_credit':
				return translate('recommendations.rembourser_credit', {
					loan: recommendation.loanName,
					amount: moneyShort(recommendation.outstandingCents),
					rate: percent(recommendation.rate, 2),
					safeRate: percent(recommendation.safeRate, 2),
					saved: moneyShort(recommendation.interestSavedCents),
				});
			case 'objectif_sous_finance':
				return translate('recommendations.objectif_sous_finance', {
					goal: recommendation.goalName,
					amount: moneyShort(recommendation.missingMonthlyCents),
					date: month(recommendation.targetDate),
				});
			case 'renforcer_classe':
				return recommendation.accountName
					? translate('recommendations.renforcer_classe_compte', {
							assetClass: translate(`assetClasses.${recommendation.assetClass}`),
							score: percent(recommendation.score, 0),
							account: recommendation.accountName,
							yield: percent(recommendation.accountYield, 2),
						})
					: translate('recommendations.renforcer_classe', {
							assetClass: translate(`assetClasses.${recommendation.assetClass}`),
							score: percent(recommendation.score, 0),
						});
		}
	};

	if (recommendations.length === 0) {
		return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={translate('dashboard.noRecommendation')} />;
	}
	return (
		<List
			size="small"
			dataSource={[...recommendations]}
			renderItem={(recommendation, index) => (
				<List.Item key={index}>
					<List.Item.Meta avatar={<BulbOutlined />} description={<Typography.Text>{textOf(recommendation)}</Typography.Text>} />
				</List.Item>
			)}
		/>
	);
};

export default RecommendationList;
