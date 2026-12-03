import {currentMonth, isMonthKey} from '@core/metrics/months';
import {getDb} from '@server/db/client';
import {handle} from '@server/http/responses';
import {
	getAccountYields,
	getBudget,
	getBudgetForecast,
	getBudgetHistory,
	getFiStatus,
	getGoals,
	getOverview,
	getPatrimony,
} from '@server/services/analytics';
import {loadFinanceData} from '@server/services/finance-data';
import {openAlertCounts} from '@server/services/health';
import {DateTime} from 'luxon';
import {NextResponse, type NextRequest} from 'next/server';

export const dynamic = 'force-dynamic';

const boundedInt = (raw: string | null, fallback: number, max: number): number => {
	const value = Number(raw ?? fallback);
	return Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback;
};

/** Indicateurs calculés : `/api/metrics/<overview|patrimony|budget|budget-forecast|budget-history|accounts|goals|fi>`. */
export async function GET(request: NextRequest, {params}: {params: Promise<{name: string}>}): Promise<NextResponse> {
	return handle(async () => {
		const db = getDb();
		const data = loadFinanceData(db);
		const today = DateTime.now();
		const search = request.nextUrl.searchParams;
		const month = search.get('month');
		switch ((await params).name) {
			case 'overview':
				return NextResponse.json(getOverview(data, today, openAlertCounts(db)));
			case 'patrimony':
				return NextResponse.json(getPatrimony(data, today));
			case 'budget':
				return NextResponse.json(getBudget(data, month && isMonthKey(month) ? month : currentMonth(today), today));
			case 'budget-forecast':
				return NextResponse.json(getBudgetForecast(data, boundedInt(search.get('months'), 6, 24), today));
			case 'budget-history':
				return NextResponse.json(getBudgetHistory(data));
			case 'accounts':
				return NextResponse.json(getAccountYields(data, boundedInt(search.get('months'), 12, 60), today));
			case 'goals':
				return NextResponse.json(getGoals(data, today));
			case 'fi':
				return NextResponse.json(getFiStatus(data, today));
			default:
				return NextResponse.json({message: 'Indicateur inconnu'}, {status: 404});
		}
	});
}
