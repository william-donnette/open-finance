import {withAccount} from '@server/http/account-route';
import {currentMonth, isMonthKey} from '@core/metrics/months';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {
	getAccountYields,
	getBudget,
	getBudgetForecast,
	getBudgetHistory,
	getDebts,
	getFiStatus,
	getGoals,
	getOverview,
	getPatrimony,
} from '@server/services/analytics';
import {getBudgetInsights, getBudgetSuggestion} from '@server/services/budget-insights';
import {getAccountDetail, getAssetClassDetail, getLoanDetail} from '@server/services/details';
import {loadFinanceData} from '@server/services/finance-data';
import {getHealthSummary} from '@server/services/health';
import {getPositions} from '@server/services/market';
import {getGains} from '@server/services/gains';
import {getPortfolioAt, getPortfolioHistory} from '@server/services/portfolio';
import {getSuspiciousTransactions} from '@server/services/suspicious-transactions';
import {DateTime} from 'luxon';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

const boundedInt = (raw: string | null, fallback: number, max: number, min = 1): number => {
	const value = Number(raw ?? fallback);
	return Number.isInteger(value) && value >= min ? Math.min(value, max) : fallback;
};

/** Indicateurs calculés : `/api/metrics/<overview|patrimony|budget|budget-forecast|budget-history|budget-suggestion|budget-insights|accounts|goals|debts|fi|positions|portfolio|portfolio-history|gains>`. */
async function handleGet(request: NextRequest, {params}: {params: Promise<{name: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const db = getDb();
		const today = DateTime.now();
		const search = request.nextUrl.searchParams;
		const month = search.get('month');
		const name = (await params).name;
		if (name === 'positions') {
			return NextResponse.json(getPositions(db, today));
		}
		if (name === 'portfolio') {
			return NextResponse.json(getPortfolioAt(db, search.get('date') ?? today.toISODate() ?? ''));
		}
		if (name === 'gains') {
			return NextResponse.json(getGains(db, search.get('year') ?? undefined, today));
		}
		if (name === 'portfolio-history') {
			return NextResponse.json(getPortfolioHistory(db, today));
		}
		if (name === 'account-detail') {
			return NextResponse.json(
				getAccountDetail(db, Number(search.get('id')), boundedInt(search.get('months'), 0, 120, 0), today)
			);
		}
		if (name === 'asset-class-detail') {
			return NextResponse.json(getAssetClassDetail(db, search.get('code') ?? '', today));
		}
		if (name === 'loan-detail') {
			return NextResponse.json(getLoanDetail(db, Number(search.get('id')), today));
		}
		if (name === 'suspicious-transactions') {
			return NextResponse.json(getSuspiciousTransactions(db, today));
		}
		const data = loadFinanceData(db);
		switch (name) {
			case 'overview':
				return NextResponse.json(getOverview(data, today, getHealthSummary(db, today)));
			case 'patrimony':
				return NextResponse.json(getPatrimony(data, today));
			case 'budget':
				return NextResponse.json(getBudget(data, month && isMonthKey(month) ? month : currentMonth(today), today));
			case 'budget-forecast':
				return NextResponse.json(getBudgetForecast(data, boundedInt(search.get('months'), 6, 24), today));
			case 'budget-history':
				return NextResponse.json(getBudgetHistory(data));
			case 'accounts':
				return NextResponse.json(getAccountYields(data, boundedInt(search.get('months'), 0, 120, 0), today));
			case 'goals':
				return NextResponse.json(getGoals(data, today));
			case 'debts':
				return NextResponse.json(getDebts(data, today));
			case 'budget-suggestion':
				return NextResponse.json(getBudgetSuggestion(data, today));
			case 'budget-insights':
				return NextResponse.json(getBudgetInsights(data, month && isMonthKey(month) ? month : currentMonth(today), today));
			case 'fi':
				return NextResponse.json(getFiStatus(data, today));
			default:
				return NextResponse.json({message: 'Indicateur inconnu'}, {status: 404});
		}
	});
}

export const GET = withAccount(handleGet);
