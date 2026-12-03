/** @type {import('next').NextConfig} */
const nextConfig = {
	transpilePackages: ['@refinedev/antd'],
	output: 'standalone',
	turbopack: {},
	// Modules natifs ou lourds chargés uniquement côté serveur
	serverExternalPackages: ['better-sqlite3', 'exceljs', 'node-cron'],
	experimental: {
		optimizePackageImports: ['antd', '@ant-design/icons', '@ant-design/plots'],
	},
};

export default nextConfig;
