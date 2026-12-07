import {DownloadOutlined, FileTextOutlined, InboxOutlined} from '@ant-design/icons';
import {API_URL} from '@config';
import {useCsvImport} from '@features/settings/hooks/useCsvImport';
import {useTranslate} from '@refinedev/core';
import {Alert, Button, Card, Descriptions, List, Popconfirm, Segmented, Space, Tag, Typography, Upload} from 'antd';
import {useState, type FunctionComponent} from 'react';

type CsvMode = 'merge' | 'replace';

/**
 * Export complet de toute la base en un CSV lisible (UTF-8 BOM, séparateur ';', montants en euros)
 * et réimport complet (aperçu puis fusion ou remplacement atomique).
 */
const CsvBackupCard: FunctionComponent = () => {
	const translate = useTranslate();
	const [file, setFile] = useState<File | null>(null);
	const [mode, setMode] = useState<CsvMode>('merge');
	const csvImport = useCsvImport();
	const preview = csvImport.result;

	const choose = (chosen: File): false => {
		setFile(chosen);
		csvImport.reset();
		return false;
	};

	const confirmImport = (): void => {
		if (file) {
			void csvImport.run(file, {dryRun: false, replace: mode === 'replace'});
		}
	};

	return (
		<Card
			size="small"
			title={
				<Space>
					<FileTextOutlined />
					<span>{translate('settings.csvTitle')}</span>
				</Space>
			}
			extra={
				<Button type="primary" icon={<DownloadOutlined />} href={`${API_URL}/export/csv`}>
					{translate('settings.csvExportButton')}
				</Button>
			}
		>
			<Space orientation="vertical" size="middle" className="w-full">
				<Typography.Text type="secondary">{translate('settings.csvDescription')}</Typography.Text>

				<Upload.Dragger accept=".csv" multiple={false} showUploadList={false} beforeUpload={choose}>
					<p className="ant-upload-drag-icon">
						<InboxOutlined />
					</p>
					<p className="ant-upload-text">{file ? file.name : translate('settings.csvDrop')}</p>
					<p className="ant-upload-hint">{translate('settings.csvDropHint')}</p>
				</Upload.Dragger>

				{file && (
					<div className="flex flex-wrap items-center gap-2">
						<Segmented<CsvMode>
							value={mode}
							onChange={(next) => {
								setMode(next);
								csvImport.reset();
							}}
							options={[
								{value: 'merge', label: translate('settings.csvModes.merge')},
								{value: 'replace', label: translate('settings.csvModes.replace')},
							]}
						/>
						<Button loading={csvImport.isRunning} onClick={() => void csvImport.run(file, {dryRun: true, replace: mode === 'replace'})}>
							{translate('settings.csvPreview')}
						</Button>
						{mode === 'replace' ? (
							<Popconfirm
								title={translate('settings.csvReplaceConfirm')}
								okText={translate('settings.csvConfirm')}
								cancelText={translate('buttons.cancel')}
								onConfirm={confirmImport}
							>
								<Button type="primary" danger disabled={!preview?.dryRun} loading={csvImport.isRunning}>
									{translate('settings.csvConfirm')}
								</Button>
							</Popconfirm>
						) : (
							<Button type="primary" disabled={!preview?.dryRun} loading={csvImport.isRunning} onClick={confirmImport}>
								{translate('settings.csvConfirm')}
							</Button>
						)}
					</div>
				)}

				{preview && (
					<>
						<Alert
							type={preview.dryRun ? 'info' : 'success'}
							showIcon
							title={translate(preview.dryRun ? 'settings.csvPreviewResult' : 'settings.csvDoneResult')}
						/>
						<Descriptions size="small" column={2} bordered>
							<Descriptions.Item label={translate('settings.csvImportedRows')}>{preview.imported}</Descriptions.Item>
							<Descriptions.Item label={translate('settings.csvSkipped')}>{preview.skipped}</Descriptions.Item>
						</Descriptions>
						{Object.keys(preview.bySection).length > 0 && (
							<Space size={[6, 6]} wrap>
								{Object.entries(preview.bySection).map(([section, count]) => (
									<Tag key={section} color="blue">
										{section} : {count}
									</Tag>
								))}
							</Space>
						)}
						{preview.warnings.length > 0 && (
							<List
								size="small"
								header={translate('settings.csvWarnings')}
								dataSource={preview.warnings.slice(0, 20)}
								renderItem={(warning) => <List.Item>{warning}</List.Item>}
							/>
						)}
					</>
				)}
			</Space>
		</Card>
	);
};

export default CsvBackupCard;
