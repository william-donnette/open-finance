import {Result, Skeleton} from 'antd';
import type {FunctionComponent, ReactNode} from 'react';

interface PageStateProps {
	isLoading: boolean;
	isError: boolean;
	errorTitle: string;
	children: ReactNode;
}

/** États chargement / erreur d'une page d'indicateurs, puis le rendu nominal. */
const PageState: FunctionComponent<PageStateProps> = ({isLoading, isError, errorTitle, children}) => {
	if (isLoading) {
		return <Skeleton active paragraph={{rows: 8}} />;
	}
	if (isError) {
		return <Result status="warning" title={errorTitle} />;
	}
	return <>{children}</>;
};

export default PageState;
