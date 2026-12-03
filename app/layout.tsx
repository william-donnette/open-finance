import {APP_NAME, DEFAULT_LANGUAGE} from '@config';
import type {Metadata, Viewport} from 'next';
import {Suspense, type ReactNode} from 'react';
import ClientContext from './_context';
import './globals.css';

export const metadata: Metadata = {
	title: APP_NAME,
	description: 'Tableau de bord de finances personnelles et conseiller local',
	robots: {index: false, follow: false},
};

export const viewport: Viewport = {width: 'device-width', initialScale: 1};

export default function RootLayout({children}: {children: ReactNode}) {
	return (
		<html lang={DEFAULT_LANGUAGE}>
			<body>
				<Suspense>
					<ClientContext>{children}</ClientContext>
				</Suspense>
			</body>
		</html>
	);
}
