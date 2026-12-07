'use client';

import {CopyOutlined} from '@ant-design/icons';
import {Alert, Button, Flex, Typography} from 'antd';
import type {FunctionComponent} from 'react';
import {useTranslation} from 'react-i18next';

/** Codes de secours affichés une seule fois, à conserver hors de l'application (gestionnaire de mots de passe, papier). */
const BackupCodesList: FunctionComponent<{readonly codes: ReadonlyArray<string>}> = ({codes}) => {
	const {t} = useTranslation();
	return (
		<Flex vertical gap={8}>
			<Alert type="warning" showIcon title={t('auth.backupCodes.warning')} />
			<div className="grid grid-cols-2 gap-1 font-mono">
				{codes.map((code) => (
					<Typography.Text key={code} code>
						{code}
					</Typography.Text>
				))}
			</div>
			<Button icon={<CopyOutlined />} className="self-start" onClick={() => void navigator.clipboard.writeText(codes.join('\n'))}>
				{t('auth.backupCodes.copy')}
			</Button>
		</Flex>
	);
};

export default BackupCodesList;
