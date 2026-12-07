'use client';

import {CheckOutlined, DeleteOutlined, DownloadOutlined, EyeOutlined, FileSearchOutlined, InboxOutlined, ReloadOutlined} from '@ant-design/icons';
import {API_URL} from '@config';
import {useCurrency} from '@core/hooks/useCurrency';
import type {DocumentDto} from '@core/interfaces/api';
import {DOCUMENT_TYPES, type DocumentType} from '@core/interfaces/finance';
import DocumentPreview from '@features/documents/components/document-preview';
import DocumentReviewModal from '@features/documents/components/document-review-modal';
import {DocumentControlTag, DocumentStatusTag} from '@features/documents/components/document-status-tag';
import {useDocumentActions} from '@features/documents/hooks/useDocumentActions';
import {useDelete, useList, useTranslate} from '@refinedev/core';
import {compareText} from '@ui/table-sorters';
import {App, Button, Card, Drawer, Segmented, Space, Table, Tag, Tooltip, Typography, Upload} from 'antd';
import {useState, type FunctionComponent} from 'react';

type TypeFilter = DocumentType | 'tous';

/** Délai de rafraîchissement tant qu'un document est en cours de lecture. */
const POLL_MS = 3000;
const READY_STATUSES: ReadonlyArray<DocumentDto['status']> = ['a_integrer', 'a_verifier'];

/**
 * « Mes documents » : seule porte d'entrée des données. Dépôt par glisser-déposer, lecture en arrière-plan,
 * classement par type, puis « Continuer » (intégration automatique) ou « Vérifier » (aperçu avant intégration).
 */
const DocumentsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {date, month} = useCurrency();
	const {modal} = App.useApp();
	const [filter, setFilter] = useState<TypeFilter>('tous');
	const [previewed, setPreviewed] = useState<DocumentDto | null>(null);
	const [reviewed, setReviewed] = useState<DocumentDto | null>(null);
	const actions = useDocumentActions();
	const {mutate: remove} = useDelete();
	const {result, query} = useList<DocumentDto>({
		resource: 'documents',
		pagination: {mode: 'off'},
		sorters: [{field: 'uploadedAt', order: 'desc'}],
		queryOptions: {refetchInterval: (current) => (current.state.data?.data.some((document) => ['recu', 'en_lecture'].includes(document.status)) ? POLL_MS : false)},
	});
	const all = result.data ?? [];
	const rows = filter === 'tous' ? all : all.filter((document) => document.type === filter);
	const counts = new Map(DOCUMENT_TYPES.map((type) => [type, all.filter((document) => document.type === type).length]));

	const periodOf = (document: DocumentDto): string => {
		if (!document.periodStart) {
			return '—';
		}
		if (document.periodStart === document.periodEnd) {
			return date(document.periodStart);
		}
		const sameMonth = document.periodStart.slice(0, 7) === document.periodEnd?.slice(0, 7);
		return sameMonth ? month(document.periodStart.slice(0, 7)) : `${date(document.periodStart)} → ${date(document.periodEnd)}`;
	};

	const confirmDelete = (document: DocumentDto): void => {
		modal.confirm({
			title: translate('documents.deleteTitle'),
			content: translate(document.status === 'integre' ? 'documents.deleteIntegrated' : 'documents.deleteContent', {name: document.fileName}),
			okButtonProps: {danger: true},
			okText: translate('buttons.delete'),
			cancelText: translate('buttons.cancel'),
			onOk: () => remove({resource: 'documents', id: document.id, successNotification: {type: 'success', message: translate('documents.deleted')}}),
		});
	};

	const continueIntegration = (document: DocumentDto): void => {
		if (document.status === 'a_verifier') {
			modal.confirm({
				title: translate('documents.continueUnverifiedTitle'),
				content: translate('documents.continueUnverified'),
				okText: translate('documents.continue'),
				cancelText: translate('buttons.cancel'),
				onOk: () => actions.integrate(document.id),
			});
			return;
		}
		void actions.integrate(document.id);
	};

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<div>
				<Typography.Title level={3} className="!m-0">
					{translate('documents.title')}
				</Typography.Title>
				<Typography.Text type="secondary">{translate('documents.subtitle')}</Typography.Text>
			</div>
			<Card size="small">
				<Upload.Dragger
					multiple
					showUploadList={false}
					accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.xlsx,.json,.txt"
					disabled={actions.busyId === 'upload'}
					beforeUpload={(_, files) => {
						// Un seul envoi groupé pour toute la sélection
						if (files[0] && _ === files[0]) {
							void actions.upload(files);
						}
						return Upload.LIST_IGNORE;
					}}
				>
					<p className="ant-upload-drag-icon">
						<InboxOutlined />
					</p>
					<p className="ant-upload-text">{translate('documents.drop')}</p>
					<p className="ant-upload-hint">{translate('documents.dropHint')}</p>
				</Upload.Dragger>
			</Card>
			<Segmented<TypeFilter>
				value={filter}
				onChange={setFilter}
				options={[
					{value: 'tous', label: translate('documents.all', {count: all.length})},
					...DOCUMENT_TYPES.filter((type) => (counts.get(type) ?? 0) > 0).map((type) => ({value: type, label: `${translate(`documents.types.${type}`)} (${counts.get(type) ?? 0})`})),
				]}
			/>
			<Table<DocumentDto>
				rowKey="id"
				size="small"
				loading={query.isLoading}
				dataSource={rows}
				pagination={{pageSize: 25, hideOnSinglePage: true}}
				scroll={{x: true}}
				locale={{emptyText: translate('documents.empty')}}
				columns={[
					{
						title: translate('documents.file'),
						dataIndex: 'fileName',
						sorter: (a, b) => compareText(a.fileName, b.fileName),
						render: (name: string, document) => (
							<Space orientation="vertical" size={0}>
								<Typography.Text>{name}</Typography.Text>
								{document.error && (
									<Typography.Text type="danger" className="text-xs">
										{document.error}
									</Typography.Text>
								)}
							</Space>
						),
					},
					{title: translate('documents.type'), dataIndex: 'type', render: (type: DocumentType) => <Tag>{translate(`documents.types.${type}`)}</Tag>},
					{title: translate('documents.institution'), dataIndex: 'institution', render: (value: string | null) => value ?? '—'},
					{title: translate('documents.period'), key: 'period', sorter: (a, b) => compareText(a.periodStart ?? '', b.periodStart ?? ''), render: (_, document) => periodOf(document)},
					{
						title: translate('documents.status'),
						key: 'status',
						render: (_, document) => (
							<Space size={4} wrap>
								<DocumentStatusTag status={document.status} />
								<DocumentControlTag status={document.controlStatus} />
							</Space>
						),
					},
					{title: translate('documents.uploadedAt'), dataIndex: 'uploadedAt', sorter: (a, b) => compareText(a.uploadedAt, b.uploadedAt), defaultSortOrder: 'descend', render: (value: string) => date(value)},
					{
						key: 'actions',
						fixed: 'right',
						render: (_, document) => (
							<Space size={4}>
								{READY_STATUSES.includes(document.status) && (
									<>
										<Button type="primary" size="small" icon={<CheckOutlined />} loading={actions.busyId === document.id} onClick={() => continueIntegration(document)}>
											{translate('documents.continue')}
										</Button>
										<Button size="small" icon={<FileSearchOutlined />} onClick={() => setReviewed(document)}>
											{translate('documents.verify')}
										</Button>
									</>
								)}
								<Tooltip title={translate('documents.preview')}>
									<Button size="small" icon={<EyeOutlined />} onClick={() => setPreviewed(document)} aria-label={translate('documents.preview')} />
								</Tooltip>
								<Tooltip title={translate('documents.download')}>
									<Button size="small" icon={<DownloadOutlined />} href={`${API_URL}/documents/${document.id}/file?download=1`} aria-label={translate('documents.download')} />
								</Tooltip>
								{['erreur', 'a_verifier', 'a_integrer', 'recu'].includes(document.status) && (
									<Tooltip title={translate('documents.reread')}>
										<Button size="small" icon={<ReloadOutlined />} loading={actions.busyId === document.id} onClick={() => void actions.reread(document.id)} aria-label={translate('documents.reread')} />
									</Tooltip>
								)}
								<Tooltip title={translate('buttons.delete')}>
									<Button size="small" danger icon={<DeleteOutlined />} onClick={() => confirmDelete(document)} aria-label={translate('buttons.delete')} />
								</Tooltip>
							</Space>
						),
					},
				]}
			/>
			<Drawer open={previewed !== null} size="large" title={previewed?.fileName} onClose={() => setPreviewed(null)} destroyOnHidden>
				{previewed && <DocumentPreview document={previewed} />}
			</Drawer>
			{reviewed && (
				<DocumentReviewModal
					key={reviewed.id}
					document={reviewed}
					busy={actions.busyId === reviewed.id}
					onClose={() => setReviewed(null)}
					onConfirm={(choices) =>
						void actions.integrate(reviewed.id, choices).then((done) => {
							if (done) {
								setReviewed(null);
							}
						})
					}
				/>
			)}
		</Space>
	);
};

export default DocumentsPage;
