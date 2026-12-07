import {checkRequest, hostnameOf, parseAllowedHosts, type GuardedRequest} from './request-guard';

const base: GuardedRequest = {method: 'GET', pathname: '/api/accounts', host: '127.0.0.1:3000', origin: null, fetchSite: null, allowedHosts: []};

describe('checkRequest', () => {
	it("accepte l'application elle-même et les programmes locaux sans Origin", () => {
		expect(checkRequest(base).ok).toBe(true);
		expect(checkRequest({...base, host: 'localhost:3000'}).ok).toBe(true);
		expect(checkRequest({...base, host: '[::1]:3000'}).ok).toBe(true);
		// Écriture depuis l'interface : même origine
		expect(checkRequest({...base, method: 'POST', origin: 'http://127.0.0.1:3000', fetchSite: 'same-origin'}).ok).toBe(true);
		// CLI, client MCP ou curl : ni Origin ni Sec-Fetch-Site
		expect(checkRequest({...base, method: 'POST', pathname: '/api/mcp'}).ok).toBe(true);
	});

	it('refuse un domaine piégé qui pointe vers 127.0.0.1 (DNS rebinding)', () => {
		expect(checkRequest({...base, host: 'attaquant.example:3000'}).ok).toBe(false);
		expect(checkRequest({...base, host: null}).ok).toBe(false);
	});

	it('accepte un hôte autorisé explicitement (VPN, proxy inverse)', () => {
		const allowedHosts = parseAllowedHosts('nas.tailnet.ts.net, 100.64.0.2:3000');
		expect(allowedHosts).toEqual(['nas.tailnet.ts.net', '100.64.0.2']);
		expect(checkRequest({...base, host: 'nas.tailnet.ts.net', allowedHosts}).ok).toBe(true);
		expect(checkRequest({...base, host: '100.64.0.2:3000', allowedHosts}).ok).toBe(true);
	});

	it("refuse une écriture envoyée par un autre site (formulaire d'import CSV, fetch)", () => {
		expect(checkRequest({...base, method: 'POST', pathname: '/api/import/csv', origin: 'https://site-malveillant.example', fetchSite: 'cross-site'}).ok).toBe(false);
		// Navigateur sans Sec-Fetch-Site : l'Origin suffit
		expect(checkRequest({...base, method: 'DELETE', origin: 'https://site-malveillant.example'}).ok).toBe(false);
		// Autre port de la même machine : autre origine
		expect(checkRequest({...base, method: 'POST', origin: 'http://127.0.0.1:8080'}).ok).toBe(false);
		// Document en bac à sable ou fichier local : Origin « null »
		expect(checkRequest({...base, method: 'POST', origin: 'null'}).ok).toBe(false);
	});

	it("refuse la lecture de l'API depuis un autre site mais laisse ouvrir les pages", () => {
		expect(checkRequest({...base, fetchSite: 'cross-site'}).ok).toBe(false);
		expect(checkRequest({...base, pathname: '/budget', fetchSite: 'cross-site'}).ok).toBe(true);
	});
});

describe('hostnameOf', () => {
	it('retire le port et normalise la casse', () => {
		expect(hostnameOf('LocalHost:3000')).toBe('localhost');
		expect(hostnameOf('[::1]:3000')).toBe('[::1]');
		expect(hostnameOf('127.0.0.1')).toBe('127.0.0.1');
	});
});
