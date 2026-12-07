import {API_URL} from '@config';
import type {DocumentDto} from '@core/interfaces/api';
import {Image} from 'antd';
import type {FunctionComponent} from 'react';

/** Aperçu du fichier d'origine : PDF dans un cadre, image affichée ; les autres formats se téléchargent. */
const DocumentPreview: FunctionComponent<{document: DocumentDto; height?: string}> = ({document, height = 'calc(100vh - 200px)'}) => {
	const url = `${API_URL}/documents/${document.id}/file`;
	if (document.mimeType.startsWith('image/')) {
		return <Image src={url} alt={document.fileName} className="max-w-full" />;
	}
	if (document.mimeType === 'application/pdf') {
		return <iframe title={document.fileName} src={url} className="w-full rounded border-0" style={{height}} />;
	}
	return <iframe title={document.fileName} src={url} sandbox="" className="w-full rounded border" style={{height}} />;
};

export default DocumentPreview;
