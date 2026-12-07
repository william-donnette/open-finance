'use client';

import SignInCard from '@features/auth/components/sign-in-card';
import TwoFactorSetupCard from '@features/auth/components/two-factor-setup-card';
import {AccountStatusContext, useAccountStatusLoader} from '@features/auth/hooks/useAccountStatus';
import {Button, Flex, Result, Spin} from 'antd';
import type {FunctionComponent, PropsWithChildren} from 'react';
import {useTranslation} from 'react-i18next';

/**
 * Porte d'entrée de l'interface. Sans authentification (`AUTH_ENABLED` absent), l'application s'ouvre directement sur
 * le compte local. En mode multi-comptes : connexion, puis enregistrement obligatoire du second facteur, avant de
 * rendre l'application (aucune requête de données n'est envoyée avant).
 */
const AuthGate: FunctionComponent<PropsWithChildren> = ({children}) => {
	const {t} = useTranslation();
	const state = useAccountStatusLoader();
	const {status, isError, refresh, signOut} = state;

	if (!status) {
		return (
			<Flex align="center" justify="center" className="min-h-screen">
				{isError ? (
					<Result
						status="error"
						title={t('auth.unavailable')}
						extra={
							<Button type="primary" onClick={() => void refresh()}>
								{t('auth.retry')}
							</Button>
						}
					/>
				) : (
					<Spin size="large" />
				)}
			</Flex>
		);
	}
	if (status.authEnabled && !status.signedIn) {
		return <SignInCard onSignedIn={refresh} />;
	}
	if (status.authEnabled && !status.twoFactorEnabled) {
		return <TwoFactorSetupCard username={status.username} onEnabled={refresh} onSignOut={signOut} />;
	}
	return <AccountStatusContext.Provider value={state}>{children}</AccountStatusContext.Provider>;
};

export default AuthGate;
