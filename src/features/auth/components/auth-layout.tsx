'use client';

import {FundOutlined} from '@ant-design/icons';
import {APP_NAME} from '@config';
import {Card, Flex, Typography} from 'antd';
import type {FunctionComponent, PropsWithChildren} from 'react';

/** Cadre des écrans de connexion et d'enregistrement du second facteur (avant tout accès aux données). */
const AuthLayout: FunctionComponent<PropsWithChildren<{readonly title: string}>> = ({title, children}) => (
	<Flex align="center" justify="center" className="min-h-screen p-4" style={{background: '#f5f5f5'}}>
		<Card className="w-full" style={{maxWidth: 440}}>
			<Flex vertical gap={16}>
				<Flex align="center" gap={8}>
					<FundOutlined style={{fontSize: 24}} />
					<Typography.Title level={4} className="!m-0">
						{APP_NAME}
					</Typography.Title>
				</Flex>
				<Typography.Title level={5} className="!m-0">
					{title}
				</Typography.Title>
				{children}
			</Flex>
		</Card>
	</Flex>
);

export default AuthLayout;
