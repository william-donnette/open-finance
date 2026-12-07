import {accountIdOfKey, bearerTokenOf} from './keys';

describe('clés MCP', () => {
	it('extrait le jeton Bearer seulement pour une clé Open Finance', () => {
		expect(bearerTokenOf('Bearer of_abc')).toBe('of_abc');
		expect(bearerTokenOf('bearer   of_abc')).toBe('of_abc');
		expect(bearerTokenOf('Bearer xyz')).toBeNull();
		expect(bearerTokenOf(null)).toBeNull();
	});

	it('lit le compte inscrit dans une clé du mode multi-comptes', () => {
		expect(accountIdOfKey('of_VPH2OyUv9qouvIzlJHMFnlkbKx52Lm7Y.secret-part_x')).toBe('VPH2OyUv9qouvIzlJHMFnlkbKx52Lm7Y');
		// Clé du compte local (sans point) ou compte vide
		expect(accountIdOfKey('of_Hw3XpHHdC_XY2gZfO-Qp__7Y8wocTYEBwIs0LpCreBE')).toBeNull();
		expect(accountIdOfKey('of_.secret')).toBeNull();
	});
});
