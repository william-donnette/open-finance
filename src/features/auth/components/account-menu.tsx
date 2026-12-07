'use client';

import {LogoutOutlined, UserOutlined} from '@ant-design/icons';
import {useAccountStatus} from '@features/auth/hooks/useAccountStatus';
import {Button, Dropdown} from 'antd';
import type {FunctionComponent} from 'react';
import {useTranslation} from 'react-i18next';

/** Compte connecté et déconnexion (mode multi-comptes seulement ; rien sans authentification). */
const AccountMenu: FunctionComponent = () => {
	const {t} = useTranslation();
	const {status, signOut} = useAccountStatus();
	if (!status?.authEnabled) {
		return null;
	}
	return (
		<Dropdown
			trigger={['click']}
			menu={{
				items: [{key: 'sign-out', icon: <LogoutOutlined />, label: t('auth.signOut')}],
				onClick: () => void signOut(),
			}}
		>
			<Button icon={<UserOutlined />}>{status.username}</Button>
		</Dropdown>
	);
};

export default AccountMenu;
