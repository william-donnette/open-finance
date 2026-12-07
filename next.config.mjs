const isDev = process.env.NODE_ENV === 'development';

/**
 * Politique de sécurité du contenu : le navigateur ne charge et n'envoie rien hors de l'application (aucune donnée ne
 * peut partir vers un autre domaine, même si un texte malveillant parvenait à s'exécuter). Styles en ligne requis par
 * Ant Design ; scripts en ligne requis par Next sans nonce ; `unsafe-eval` et WebSocket seulement en développement.
 */
const contentSecurityPolicy = [
	"default-src 'self'",
	`script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"font-src 'self' data:",
	`connect-src 'self'${isDev ? ' ws:' : ''}`,
	// Aperçu des documents et du rapport mensuel dans des cadres de l'application
	"frame-src 'self' blob: data:",
	"frame-ancestors 'self'",
	"worker-src 'self' blob:",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
].join('; ');

const securityHeaders = [
	{key: 'X-Content-Type-Options', value: 'nosniff'},
	{key: 'X-Frame-Options', value: 'SAMEORIGIN'},
	{key: 'Referrer-Policy', value: 'no-referrer'},
	{key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'},
	{key: 'Cross-Origin-Opener-Policy', value: 'same-origin'},
	{key: 'Cross-Origin-Resource-Policy', value: 'same-origin'},
];

/** @type {import('next').NextConfig} */
const nextConfig = {
	transpilePackages: ['@refinedev/antd'],
	output: 'standalone',
	turbopack: {},
	poweredByHeader: false,
	// Modules natifs ou lourds chargés uniquement côté serveur
	serverExternalPackages: ['better-sqlite3', 'exceljs', 'node-cron', 'pdfjs-dist'],
	// Garantit l'embarquement du worker pdf.js (chargé dynamiquement) dans l'image standalone
	outputFileTracingIncludes: {
		'/api/**': ['./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'],
	},
	experimental: {
		optimizePackageImports: ['antd', '@ant-design/icons', '@ant-design/plots'],
	},
	async headers() {
		return [
			{source: '/:path*', headers: securityHeaders},
			// Un en-tête de next.config remplace celui de la route : le fichier d'un document garde sa propre politique,
			// plus stricte (bac à sable, aucun chargement), définie dans app/api/documents/[id]/file/route.ts
			{source: '/:path((?!api/documents/[^/]+/file$).*)', headers: [{key: 'Content-Security-Policy', value: contentSecurityPolicy}]},
		];
	},
};

export default nextConfig;
