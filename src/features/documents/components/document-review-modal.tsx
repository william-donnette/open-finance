import {useCurrency} from '@core/hooks/useCurrency';
import type {DocumentDto} from '@core/interfaces/api';
import {ASSET_CLASS_CODES, ENVELOPES} from '@core/interfaces/finance';
import DocumentPreview from '@features/documents/components/document-preview';
import {DocumentControlTag} from '@features/documents/components/document-status-tag';
import type {ReviewChoices} from '@features/documents/hooks/useDocumentActions';
import {useList, useTranslate} from '@refinedev/core';
import {Alert, Checkbox, Col, Descriptions, Input, Modal, Row, Select, Space, Switch, Table, Typography} from 'antd';
import {useState, type FunctionComponent} from 'react';

interface SimpleAccount {
	id: number;
	name: string;
}

interface SimpleCategory {
	id: number;
	name: string;
}

interface DocumentReviewModalProps {
	document: DocumentDto | null;
	busy: boolean;
	onClose: () => void;
	onConfirm: (choices: ReviewChoices) => void;
}

const NEW_ACCOUNT = -1;

/**
 * « Vérifier » : aperçu du document à côté de sa lecture. L'utilisateur choisit le compte (ou en crée un),
 * écarte des lignes et corrige des catégories ; les corrections peuvent devenir des règles apprises.
 */
const DocumentReviewModal: FunctionComponent<DocumentReviewModalProps> = ({document, busy, onClose, onConfirm}) => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const accountsQuery = useList<SimpleAccount>({resource: 'accounts', pagination: {mode: 'off'}});
	const categoriesQuery = useList<SimpleCategory>({resource: 'categories', pagination: {mode: 'off'}});
	const stored = document?.extraction ?? null;
	const extraction = stored?.extraction ?? null;
	const [accountId, setAccountId] = useState<number>(document?.accountId ?? NEW_ACCOUNT);
	const [newName, setNewName] = useState(() => (extraction ? [extraction.institution, extraction.account.label ?? extraction.account.number].filter(Boolean).join(' ') : ''));
	const [assetClass, setAssetClass] = useState<string>('comptes_courants');
	const [envelope, setEnvelope] = useState<string>('courant');
	const [excluded, setExcluded] = useState<Array<number>>([]);
	const [categoryByLine, setCategoryByLine] = useState<Record<number, number | null>>({});
	const [learn, setLearn] = useState(true);

	if (!document || !extraction) {
		return null;
	}
	const categoryOptions = (categoriesQuery.result.data ?? []).map((category) => ({value: category.id, label: category.name}));
	const accountOptions = [
		{value: NEW_ACCOUNT, label: translate('documents.review.newAccount')},
		...(accountsQuery.result.data ?? []).map((account) => ({value: account.id, label: account.name})),
	];

	const confirm = (): void =>
		onConfirm({
			accountId: accountId === NEW_ACCOUNT ? null : accountId,
			newAccount: accountId === NEW_ACCOUNT ? {name: newName, assetClass, envelope} : null,
			excludedLines: excluded,
			categoryByLine,
			learn,
		});

	return (
		<Modal
			open
			width="min(1400px, 96vw)"
			title={translate('documents.review.title', {name: document.fileName})}
			okText={translate('documents.review.confirm')}
			cancelText={translate('buttons.cancel')}
			confirmLoading={busy}
			onCancel={onClose}
			onOk={confirm}
			okButtonProps={{disabled: accountId === NEW_ACCOUNT && !newName.trim()}}
		>
			<Row gutter={16}>
				<Col xs={24} lg={10}>
					<DocumentPreview document={document} height="70vh" />
				</Col>
				<Col xs={24} lg={14}>
					<Space orientation="vertical" className="w-full">
						{stored?.control && stored.control.status !== 'verifie' && (
							<Alert type={stored.control.status === 'ecart' ? 'error' : 'warning'} showIcon title={translate(`documents.review.control_${stored.control.status}`, {gap: money(stored.control.gapCents)})} />
						)}
						{(stored?.rejected ?? 0) > 0 && <Alert type="warning" showIcon title={translate('documents.review.rejected', {count: stored?.rejected ?? 0})} />}
						<Descriptions size="small" column={2} bordered>
							<Descriptions.Item label={translate('documents.institution')}>{extraction.institution}</Descriptions.Item>
							<Descriptions.Item label={translate('documents.control')}>
								<DocumentControlTag status={document.controlStatus} />
							</Descriptions.Item>
							<Descriptions.Item label={translate('documents.period')}>
								{extraction.kind === 'releve' ? `${date(extraction.periodStart)} → ${date(extraction.periodEnd)}` : date(extraction.date)}
							</Descriptions.Item>
							<Descriptions.Item label={translate('documents.review.reference')}>{extraction.account.iban ?? extraction.account.number ?? '—'}</Descriptions.Item>
							{extraction.kind === 'releve' && (
								<>
									<Descriptions.Item label={translate('documents.review.opening')}>{money(extraction.openingBalanceCents)}</Descriptions.Item>
									<Descriptions.Item label={translate('documents.review.closing')}>{money(extraction.closingBalanceCents)}</Descriptions.Item>
								</>
							)}
							{extraction.kind === 'solde' && <Descriptions.Item label={translate('documents.review.balance')}>{money(extraction.balanceCents)}</Descriptions.Item>}
						</Descriptions>
						<Space wrap>
							<Typography.Text strong>{translate('documents.review.account')}</Typography.Text>
							<Select className="min-w-64" value={accountId} options={accountOptions} onChange={setAccountId} showSearch optionFilterProp="label" />
							{accountId === NEW_ACCOUNT && (
								<>
									<Input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder={translate('documents.review.accountName')} className="w-56" />
									<Select
										value={assetClass}
										onChange={setAssetClass}
										className="w-44"
										options={ASSET_CLASS_CODES.map((code) => ({value: code, label: translate(`assetClasses.${code}`)}))}
									/>
									<Select value={envelope} onChange={setEnvelope} className="w-36" options={ENVELOPES.map((code) => ({value: code, label: translate(`envelopes.${code}`)}))} />
								</>
							)}
						</Space>
						<Table
							rowKey="line"
							size="small"
							pagination={{pageSize: 50, hideOnSinglePage: true}}
							scroll={{y: '45vh'}}
							dataSource={[...extraction.transactions]}
							columns={[
								{
									key: 'keep',
									width: 40,
									render: (_, item) => (
										<Checkbox
											checked={!excluded.includes(item.line)}
											aria-label={translate('documents.review.keep')}
											onChange={(event) => setExcluded((current) => (event.target.checked ? current.filter((line) => line !== item.line) : [...current, item.line]))}
										/>
									),
								},
								{title: translate('documents.review.date'), dataIndex: 'date', width: 100, render: (value: string) => date(value)},
								{
									title: translate('documents.review.label'),
									render: (_, item) => (
										<div>
											<div>{item.label}</div>
											{item.details && <Typography.Text type="secondary" className="text-xs">{item.details}</Typography.Text>}
										</div>
									),
								},
								{title: translate('documents.review.amount'), dataIndex: 'amountCents', align: 'right', width: 110, render: (value: number) => money(value)},
								{
									title: translate('documents.review.category'),
									width: 200,
									render: (_, item) => (
										<Select
											allowClear
											size="small"
											className="w-full"
											placeholder={translate('documents.review.automatic')}
											value={categoryByLine[item.line] ?? undefined}
											options={categoryOptions}
											showSearch
											optionFilterProp="label"
											onChange={(value: number | undefined) =>
												setCategoryByLine((current) => {
													const next = {...current};
													if (value === undefined) {
														delete next[item.line];
													} else {
														next[item.line] = value;
													}
													return next;
												})
											}
										/>
									),
								},
							]}
						/>
						<Space>
							<Switch checked={learn} onChange={setLearn} aria-label={translate('documents.review.learn')} />
							<Typography.Text>{translate('documents.review.learn')}</Typography.Text>
						</Space>
					</Space>
				</Col>
			</Row>
		</Modal>
	);
};

export default DocumentReviewModal;
