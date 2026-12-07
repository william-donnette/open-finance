'use client';

import {KeyOutlined, LockOutlined, LogoutOutlined} from '@ant-design/icons';
import BackupCodesList from '@features/auth/components/backup-codes-list';
import {useAccountStatus} from '@features/auth/hooks/useAccountStatus';
import {authPost} from '@features/auth/hooks/useAuthApi';
import {App, Button, Card, Divider, Flex, Form, Input, Typography} from 'antd';
import type {FunctionComponent} from 'react';
import {useState} from 'react';
import {useTranslation} from 'react-i18next';

/** Longueur minimale des mots de passe (identique au serveur). */
const MIN_PASSWORD_LENGTH = 12;

interface PasswordValues {
	readonly currentPassword: string;
	readonly newPassword: string;
	readonly confirmation: string;
}

/**
 * Sécurité du compte (mode multi-comptes) : changement de mot de passe (les autres sessions sont fermées), nouveaux
 * codes de secours et déconnexion des autres appareils. Rien n'est affiché sans authentification.
 */
const SecurityCard: FunctionComponent = () => {
	const {t} = useTranslation();
	const {message} = App.useApp();
	const {status} = useAccountStatus();
	const [passwordForm] = Form.useForm<PasswordValues>();
	const [codes, setCodes] = useState<ReadonlyArray<string> | null>(null);
	const [isRunning, setIsRunning] = useState(false);

	if (!status?.authEnabled) {
		return null;
	}

	const run = async <T,>(path: string, body: Record<string, unknown>, onSuccess: (data: T) => void): Promise<void> => {
		setIsRunning(true);
		try {
			const result = await authPost<T>(path, body);
			if (result.ok) {
				onSuccess(result.data);
			} else {
				void message.error(t(result.errorKey));
			}
		} finally {
			setIsRunning(false);
		}
	};

	const changePassword = (values: PasswordValues): Promise<void> =>
		run('change-password', {currentPassword: values.currentPassword, newPassword: values.newPassword, revokeOtherSessions: true}, () => {
			passwordForm.resetFields();
			void message.success(t('auth.security.passwordChanged'));
		});

	const regenerateCodes = ({password}: {password: string}): Promise<void> =>
		run<{backupCodes: ReadonlyArray<string>}>('two-factor/generate-backup-codes', {password}, (data) => setCodes(data.backupCodes));

	const revokeOthers = (): Promise<void> => run('revoke-other-sessions', {}, () => void message.success(t('auth.security.sessionsRevoked')));

	return (
		<Card size="small" title={t('auth.security.title')}>
			<Flex vertical gap={8}>
				<Typography.Text type="secondary">{t('auth.security.intro', {username: status.username ?? ''})}</Typography.Text>
				<Divider titlePlacement="start" plain>
					{t('auth.security.changePassword')}
				</Divider>
				<Form<PasswordValues> form={passwordForm} layout="vertical" onFinish={(values) => void changePassword(values)} requiredMark={false} disabled={isRunning} style={{maxWidth: 420}}>
					<Form.Item name="currentPassword" label={t('auth.security.currentPassword')} rules={[{required: true, message: t('auth.signIn.passwordRequired')}]}>
						<Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
					</Form.Item>
					<Form.Item
						name="newPassword"
						label={t('auth.security.newPassword')}
						rules={[{required: true, min: MIN_PASSWORD_LENGTH, message: t('auth.errors.passwordTooShort')}]}
					>
						<Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
					</Form.Item>
					<Form.Item
						name="confirmation"
						label={t('auth.security.confirmPassword')}
						dependencies={['newPassword']}
						rules={[
							{required: true, message: t('auth.signIn.passwordRequired')},
							({getFieldValue}) => ({
								validator: (_, value: string) => (value === getFieldValue('newPassword') ? Promise.resolve() : Promise.reject(new Error(t('auth.security.mismatch')))),
							}),
						]}
					>
						<Input.Password prefix={<LockOutlined />} autoComplete="new-password" />
					</Form.Item>
					<Button htmlType="submit" loading={isRunning}>
						{t('auth.security.changePassword')}
					</Button>
				</Form>
				<Divider titlePlacement="start" plain>
					{t('auth.security.backupCodes')}
				</Divider>
				{codes ? (
					<BackupCodesList codes={codes} />
				) : (
					<Form<{password: string}> layout="inline" onFinish={(values) => void regenerateCodes(values)} requiredMark={false} disabled={isRunning}>
						<Form.Item name="password" rules={[{required: true, message: t('auth.signIn.passwordRequired')}]}>
							<Input.Password prefix={<LockOutlined />} placeholder={t('auth.signIn.password')} autoComplete="current-password" />
						</Form.Item>
						<Button htmlType="submit" icon={<KeyOutlined />} loading={isRunning}>
							{t('auth.security.regenerateCodes')}
						</Button>
					</Form>
				)}
				<Divider titlePlacement="start" plain>
					{t('auth.security.sessions')}
				</Divider>
				<Button icon={<LogoutOutlined />} className="self-start" loading={isRunning} onClick={() => void revokeOthers()}>
					{t('auth.security.revokeOthers')}
				</Button>
			</Flex>
		</Card>
	);
};

export default SecurityCard;
