import {CheckCircleOutlined, CloseCircleOutlined, KeyOutlined, StopOutlined} from '@ant-design/icons';
import {API_URL} from '@config';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import {useMetric} from '@core/hooks/useMetric';
import type {ApiKeyDto, AuditEntryDto} from '@core/interfaces/api';
import {useNotification, useTranslate} from '@refinedev/core';
import {STATUS_COLORS} from '@theme';
import {Alert, Button, Input, Modal, Popconfirm, Segmented, Space, Table, Tag, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

type Scope = ApiKeyDto['scope'];

/**
 * Accès MCP : clés d'API (lecture ou lecture-écriture) pour qu'un assistant externe comme Claude consulte
 * Open Finance et y dépose des documents ; chaque appel est journalisé ci-dessous.
 */
const McpAccessCard: FunctionComponent = () => {
	const translate = useTranslate();
	const {date} = useCurrency();
	const {open} = useNotification();
	const keys = useMetric<Array<ApiKeyDto>>('api-keys');
	const log = useMetric<Array<AuditEntryDto>>('audit-log');
	const create = useAction<ApiKeyDto & {key: string}>('api-keys');
	const [name, setName] = useState('Claude');
	const [scope, setScope] = useState<Scope>('lecture');
	const [created, setCreated] = useState<string | null>(null);
	const endpoint = typeof window === 'undefined' ? `${API_URL}/mcp` : new URL(`${API_URL}/mcp`, window.location.origin).toString();
	const command = created ? `claude mcp add --transport http open-finance ${endpoint} --header "Authorization: Bearer ${created}"` : '';

	const revoke = async (id: number): Promise<void> => {
		const response = await fetch(`${API_URL}/api-keys/${id}`, {method: 'DELETE'});
		if (!response.ok) {
			open?.({type: 'error', message: translate('mcp.revokeFailed')});
		}
		keys.refetch();
	};

	return (
		<Space orientation="vertical" className="w-full">
			<Typography.Text type="secondary">{translate('mcp.intro', {endpoint})}</Typography.Text>
			<Space wrap>
				<Input value={name} onChange={(event) => setName(event.target.value)} placeholder={translate('mcp.keyName')} className="w-48" />
				<Segmented<Scope>
					value={scope}
					onChange={setScope}
					options={[
						{value: 'lecture', label: translate('mcp.scopes.lecture')},
						{value: 'ecriture', label: translate('mcp.scopes.ecriture')},
					]}
				/>
				<Button
					type="primary"
					icon={<KeyOutlined />}
					loading={create.isRunning}
					disabled={!name.trim()}
					onClick={() =>
						void create.run({name: name.trim(), scope}).then((result) => {
							if (result) {
								setCreated(result.key);
								keys.refetch();
							}
						})
					}
				>
					{translate('mcp.create')}
				</Button>
			</Space>
			<Table<ApiKeyDto>
				rowKey="id"
				size="small"
				pagination={false}
				dataSource={keys.data ?? []}
				locale={{emptyText: translate('mcp.noKey')}}
				columns={[
					{title: translate('mcp.keyName'), dataIndex: 'name'},
					{title: translate('mcp.prefix'), dataIndex: 'prefix', render: (prefix: string) => <Typography.Text code>{`${prefix}…`}</Typography.Text>},
					{title: translate('mcp.scope'), dataIndex: 'scope', render: (value: Scope) => <Tag>{translate(`mcp.scopes.${value}`)}</Tag>},
					{title: translate('mcp.lastUsed'), dataIndex: 'lastUsedAt', render: (value: string | null) => (value ? date(value) : '—')},
					{
						key: 'state',
						render: (_, row) =>
							row.revokedAt ? (
								<Tag icon={<StopOutlined />}>{translate('mcp.revoked')}</Tag>
							) : (
								<Popconfirm title={translate('mcp.revokeConfirm', {name: row.name})} onConfirm={() => void revoke(row.id)}>
									<Button size="small" danger>
										{translate('mcp.revoke')}
									</Button>
								</Popconfirm>
							),
					},
				]}
			/>
			<Typography.Text strong>{translate('mcp.journal')}</Typography.Text>
			<Table<AuditEntryDto>
				rowKey="id"
				size="small"
				pagination={{pageSize: 10, hideOnSinglePage: true}}
				dataSource={log.data ?? []}
				locale={{emptyText: translate('mcp.noActivity')}}
				columns={[
					{title: translate('mcp.when'), dataIndex: 'createdAt', render: (value: string) => date(value)},
					{title: translate('mcp.actor'), dataIndex: 'actor'},
					{title: translate('mcp.action'), dataIndex: 'action'},
					{
						title: translate('mcp.result'),
						dataIndex: 'ok',
						render: (value: boolean) => (
							<Tag color={value ? STATUS_COLORS.good : STATUS_COLORS.critical} icon={value ? <CheckCircleOutlined /> : <CloseCircleOutlined />}>
								{translate(value ? 'mcp.success' : 'mcp.failure')}
							</Tag>
						),
					},
				]}
			/>
			<Modal open={created !== null} title={translate('mcp.createdTitle')} onCancel={() => setCreated(null)} onOk={() => setCreated(null)} cancelButtonProps={{style: {display: 'none'}}}>
				<Space orientation="vertical" className="w-full">
					<Alert type="warning" showIcon title={translate('mcp.createdWarning')} />
					<Typography.Paragraph copyable code>
						{created}
					</Typography.Paragraph>
					<Typography.Text>{translate('mcp.claudeCommand')}</Typography.Text>
					<Typography.Paragraph copyable code>
						{command}
					</Typography.Paragraph>
				</Space>
			</Modal>
		</Space>
	);
};

export default McpAccessCard;
