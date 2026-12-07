'use client';

import {LockOutlined} from '@ant-design/icons';
import AuthLayout from '@features/auth/components/auth-layout';
import BackupCodesList from '@features/auth/components/backup-codes-list';
import {authPost} from '@features/auth/hooks/useAuthApi';
import {Alert, Button, Flex, Form, Input, QRCode, Steps, Typography} from 'antd';
import type {FunctionComponent} from 'react';
import {useState} from 'react';
import {useTranslation} from 'react-i18next';

interface Enrollment {
	readonly totpURI: string;
	readonly backupCodes: ReadonlyArray<string>;
}

/** Secret affiché en clair pour une saisie manuelle dans l'application d'authentification. */
const secretOf = (totpURI: string): string => new URL(totpURI).searchParams.get('secret') ?? '';

/**
 * Enregistrement obligatoire du second facteur, avant tout accès aux données : mot de passe, QR code à scanner,
 * codes de secours à conserver, puis premier code pour confirmer que l'application est bien configurée.
 */
const TwoFactorSetupCard: FunctionComponent<{readonly username: string | null; readonly onEnabled: () => Promise<void>; readonly onSignOut: () => Promise<void>}> = ({
	username,
	onEnabled,
	onSignOut,
}) => {
	const {t} = useTranslation();
	const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
	const [errorKey, setErrorKey] = useState<string | null>(null);
	const [isRunning, setIsRunning] = useState(false);

	const run = async (action: () => Promise<void>): Promise<void> => {
		setIsRunning(true);
		setErrorKey(null);
		try {
			await action();
		} finally {
			setIsRunning(false);
		}
	};

	const enable = ({password}: {password: string}): Promise<void> =>
		run(async () => {
			const result = await authPost<Enrollment>('two-factor/enable', {password});
			if (result.ok) {
				setEnrollment(result.data);
			} else {
				setErrorKey(result.errorKey);
			}
		});

	const confirm = (code: string): Promise<void> =>
		run(async () => {
			const result = await authPost('two-factor/verify-totp', {code});
			if (result.ok) {
				await onEnabled();
			} else {
				setErrorKey(result.errorKey);
			}
		});

	return (
		<AuthLayout title={t('auth.setup.title')}>
			<Typography.Text type="secondary">{t('auth.setup.intro', {username: username ?? ''})}</Typography.Text>
			<Steps size="small" current={enrollment ? 1 : 0} items={[{title: t('auth.setup.stepPassword')}, {title: t('auth.setup.stepApp')}]} />
			{errorKey && <Alert type="error" showIcon title={t(errorKey)} />}
			{enrollment ? (
				<Flex vertical gap={12}>
					<Typography.Text>{t('auth.setup.scan')}</Typography.Text>
					<Flex justify="center">
						<QRCode value={enrollment.totpURI} size={200} bordered={false} />
					</Flex>
					<Typography.Text type="secondary">
						{t('auth.setup.manualKey')} <Typography.Text code copyable>{secretOf(enrollment.totpURI)}</Typography.Text>
					</Typography.Text>
					<BackupCodesList codes={enrollment.backupCodes} />
					<Typography.Text strong>{t('auth.setup.confirm')}</Typography.Text>
					<Input.OTP length={6} disabled={isRunning} onChange={(code) => void confirm(code)} aria-label={t('auth.twoFactor.code')} />
				</Flex>
			) : (
				<Form<{password: string}> layout="vertical" onFinish={(values) => void enable(values)} requiredMark={false} disabled={isRunning}>
					<Form.Item name="password" label={t('auth.signIn.password')} rules={[{required: true, message: t('auth.signIn.passwordRequired')}]}>
						<Input.Password prefix={<LockOutlined />} autoComplete="current-password" autoFocus />
					</Form.Item>
					<Button type="primary" htmlType="submit" block loading={isRunning}>
						{t('auth.setup.start')}
					</Button>
				</Form>
			)}
			<Button type="link" className="!p-0 self-start" onClick={() => void onSignOut()}>
				{t('auth.signOut')}
			</Button>
		</AuthLayout>
	);
};

export default TwoFactorSetupCard;
