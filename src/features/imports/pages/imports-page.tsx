'use client';

import {ImportOutlined, InboxOutlined} from '@ant-design/icons';
import {useAction} from '@core/hooks/useAction';
import {useCurrency} from '@core/hooks/useCurrency';
import CsvBackupCard from '@features/imports/components/csv-backup-card';
import {useFileImport, type ImportKind} from '@features/imports/hooks/useFileImport';
import {useTranslate} from '@refinedev/core';
import {Alert, Button, Card, Col, Descriptions, List, Row, Segmented, Space, Typography, Upload} from 'antd';
import {useState, type FunctionComponent} from 'react';

/** Import ponctuel des données historiques : Excel (`Banque.xlsx`, `Budget Annuel`) et reprise Maybe Finance. */
const ImportsPage: FunctionComponent = () => {
	const translate = useTranslate();
	const {money, date} = useCurrency();
	const [file, setFile] = useState<File | null>(null);
	const [kind, setKind] = useState<ImportKind>('banque');
	const fileImport = useFileImport();
	const maybeImport = useAction('actions/import-maybe', 'imports.maybeDone');
	const preview = fileImport.preview;

	const choose = (chosen: File): false => {
		setFile(chosen);
		setKind(/budget/i.test(chosen.name) ? 'budget' : 'banque');
		fileImport.reset();
		return false;
	};

	return (
		<Space orientation="vertical" size="middle" className="w-full">
			<Typography.Title level={3} className="!m-0">
				{translate('imports.title')}
			</Typography.Title>
			<CsvBackupCard />
			<Row gutter={[16, 16]}>
				<Col xs={24} xl={14}>
					<Card size="small" title={translate('imports.excelTitle')}>
						<Space orientation="vertical" className="w-full">
							<Upload.Dragger accept=".xlsx" multiple={false} showUploadList={false} beforeUpload={choose}>
								<p className="ant-upload-drag-icon">
									<InboxOutlined />
								</p>
								<p className="ant-upload-text">{file ? file.name : translate('imports.drop')}</p>
								<p className="ant-upload-hint">{translate('imports.dropHint')}</p>
							</Upload.Dragger>
							{file && (
								<div className="flex flex-wrap items-center gap-2">
									<Segmented<ImportKind>
										value={kind}
										onChange={setKind}
										options={[
											{value: 'banque', label: translate('imports.kinds.banque')},
											{value: 'budget', label: translate('imports.kinds.budget')},
										]}
									/>
									<Button loading={fileImport.isRunning} onClick={() => void fileImport.run(file, kind, true)}>
										{translate('imports.preview')}
									</Button>
									<Button type="primary" disabled={!preview?.dryRun} loading={fileImport.isRunning} onClick={() => void fileImport.run(file, kind, false)}>
										{translate('imports.confirm')}
									</Button>
								</div>
							)}
							{preview && (
								<>
									<Alert type={preview.dryRun ? 'info' : 'success'} showIcon title={translate(preview.dryRun ? 'imports.previewResult' : 'imports.doneResult')} />
									<Descriptions size="small" column={3} bordered>
										<Descriptions.Item label={translate('imports.created')}>{preview.created}</Descriptions.Item>
										<Descriptions.Item label={translate('imports.updated')}>{preview.updated}</Descriptions.Item>
										<Descriptions.Item label={translate('imports.skipped')}>{preview.skipped}</Descriptions.Item>
									</Descriptions>
									{preview.conflicts.length > 0 && (
										<List
											size="small"
											header={translate('imports.conflicts', {count: preview.conflicts.length})}
											dataSource={preview.conflicts.slice(0, 20)}
											renderItem={(conflict) => (
												<List.Item>
													{translate('imports.conflict', {
														date: date(conflict.date),
														kept: money(conflict.keptCents),
														source: conflict.keptSource,
														ignored: money(conflict.ignoredCents),
													})}
												</List.Item>
											)}
										/>
									)}
									{preview.warnings.length > 0 && (
										<List size="small" header={translate('imports.warnings')} dataSource={[...preview.warnings]} renderItem={(warning) => <List.Item>{warning}</List.Item>} />
									)}
								</>
							)}
						</Space>
					</Card>
				</Col>
				<Col xs={24} xl={10}>
					<Card size="small" title={translate('imports.maybeTitle')}>
						<Space orientation="vertical">
							<Typography.Text>{translate('imports.maybeText')}</Typography.Text>
							<Button type="primary" icon={<ImportOutlined />} loading={maybeImport.isRunning} onClick={() => void maybeImport.run()}>
								{translate('imports.maybeImport')}
							</Button>
							<Typography.Text type="secondary" className="text-xs">
								{translate('imports.maybeHint')}
							</Typography.Text>
						</Space>
					</Card>
				</Col>
			</Row>
		</Space>
	);
};

export default ImportsPage;
