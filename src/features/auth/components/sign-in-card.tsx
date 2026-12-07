'use client';

import {LockOutlined, SafetyOutlined, UserOutlined} from '@ant-design/icons';
import AuthLayout from '@features/auth/components/auth-layout';
import {authPost} from '@features/auth/hooks/useAuthApi';
import {Alert, Button, Form, Input, Typography} from 'antd';
import type {FunctionComponent} from 'react';
import {useState} from 'react';
import {useTranslation} from 'react-i18next';

interface SignInValues {
	readonly username: string;
	readonly password: string;
}

type Step = 'password' | 'totp' | 'backup';

/**
 * Connexion en deux temps : identifiant et mot de passe, puis code de l'application d'authentification (ou code de
 * secours). Sans second facteur encore enregistré, la session ouvre directement l'écran d'enregistrement.
 */
const SignInCard: FunctionComponent<{readonly onSignedIn: () => Promise<void>}> = ({onSignedIn}) => {
	const {t} = useTranslation();
	const [step, setStep] = useState<Step>('password');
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

	const signIn = (values: SignInValues): Promise<void> =>
		run(async () => {
			const result = await authPost<{twoFactorRedirect?: boolean}>('sign-in/username', {username: values.username.trim().toLowerCase(), password: values.password});
			if (!result.ok) {
				setErrorKey(result.errorKey);
				return;
			}
			if (result.data.twoFactorRedirect) {
				setStep('totp');
				return;
			}
			await onSignedIn();
		});

	const verify = (code: string): Promise<void> =>
		run(async () => {
			const result = step === 'backup' ? await authPost('two-factor/verify-backup-code', {code: code.trim()}) : await authPost('two-factor/verify-totp', {code});
			if (!result.ok) {
				setErrorKey(result.errorKey);
				return;
			}
			await onSignedIn();
		});

	if (step === 'password') {
		return (
			<AuthLayout title={t('auth.signIn.title')}>
				{errorKey && <Alert type="error" showIcon title={t(errorKey)} />}
				<Form<SignInValues> layout="vertical" onFinish={(values) => void signIn(values)} requiredMark={false} disabled={isRunning}>
					<Form.Item name="username" label={t('auth.signIn.username')} rules={[{required: true, message: t('auth.signIn.usernameRequired')}]}>
						<Input prefix={<UserOutlined />} autoComplete="username" autoFocus />
					</Form.Item>
					<Form.Item name="password" label={t('auth.signIn.password')} rules={[{required: true, message: t('auth.signIn.passwordRequired')}]}>
						<Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
					</Form.Item>
					<Button type="primary" htmlType="submit" block loading={isRunning}>
						{t('auth.signIn.submit')}
					</Button>
				</Form>
			</AuthLayout>
		);
	}

	return (
		<AuthLayout title={t('auth.twoFactor.title')}>
			<Typography.Text type="secondary">{step === 'totp' ? t('auth.twoFactor.totpHint') : t('auth.twoFactor.backupHint')}</Typography.Text>
			{errorKey && <Alert type="error" showIcon title={t(errorKey)} />}
			{step === 'totp' ? (
				<Input.OTP length={6} autoFocus disabled={isRunning} onChange={(code) => void verify(code)} aria-label={t('auth.twoFactor.code')} />
			) : (
				<Input.Search
					prefix={<SafetyOutlined />}
					autoFocus
					autoComplete="one-time-code"
					enterButton={t('auth.twoFactor.verify')}
					loading={isRunning}
					onSearch={(code) => void verify(code)}
					aria-label={t('auth.twoFactor.backupCode')}
				/>
			)}
			<Button type="link" className="!p-0 self-start" onClick={() => setStep(step === 'totp' ? 'backup' : 'totp')}>
				{step === 'totp' ? t('auth.twoFactor.useBackupCode') : t('auth.twoFactor.useTotp')}
			</Button>
		</AuthLayout>
	);
};

export default SignInCard;
